'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { EventEmitter } = require('events');
const { normalizeProviderConfig, createStorageAdapter } = require('../src/sync/providers');
const { SNAPSHOT_FILE_NAME } = require('../src/sync/providers/document');
const { signRequest, objectUrl } = require('../src/sync/providers/s3');
const { httpsRequest } = require('../src/sync/providers/https');
const { encryptSnapshot, decryptSnapshot } = require('../src/sync/encryption');
const { createMemento } = require('./helpers/fake-vscode');

const snapshot = { groups: [], hosts: {}, targets: {} };

async function withTempDir(run) {
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ssh-provider-test-'));
    try {
        return await run(directory);
    } finally {
        await fs.promises.rm(directory, { recursive: true, force: true });
    }
}

/** Replace https.request with a scripted fake for the duration of `run`. */
async function withFakeHttps(run) {
    const queue = [];
    const requests = [];
    const original = https.request;
    https.request = (url, options, onResponse) => {
        const request = new EventEmitter();
        request.destroy = (error) => request.emit('error', error);
        request.end = (body) => {
            requests.push({ url: String(url), ...options, body });
            const next = queue.shift();
            queueMicrotask(() => {
                if (!next) {
                    request.emit('error', new Error('Unexpected HTTP request'));
                    return;
                }
                const response = new EventEmitter();
                response.statusCode = next.status;
                response.headers = next.headers || {};
                onResponse(response);
                if (next.body) response.emit('data', Buffer.from(next.body));
                if (next.dropConnection) response.emit('close');
                else response.emit('end');
            });
        };
        return request;
    };
    try {
        await run(queue, requests);
    } finally {
        https.request = original;
    }
}

test('folder and Settings Sync adapters store ciphertext and reject stale or plaintext writes', async () => {
    await withTempDir(async (directory) => {
        const adapters = [
            createStorageAdapter('folder', { folder: directory }, ''),
            createStorageAdapter('vscode', {}, '', { globalState: createMemento() }),
        ];
        for (const adapter of adapters) {
            const empty = await adapter.read();
            assert.equal(empty.data, null);
            const sealed = await encryptSnapshot(snapshot, 'master');
            await adapter.write(sealed, empty);
            const current = await adapter.read();
            assert.deepEqual(await decryptSnapshot(current.data, 'master'), snapshot);
            await assert.rejects(adapter.write(sealed, empty), /Remote changed/);
            await assert.rejects(adapter.write(snapshot, current), /plaintext/);
        }
        if (process.platform !== 'win32') {
            assert.equal(fs.statSync(path.join(directory, SNAPSHOT_FILE_NAME)).mode & 0o777, 0o600);
        }
        assert.deepEqual(fs.readdirSync(directory), [SNAPSHOT_FILE_NAME], 'no temporary files are left behind');
    });
});

test('folder adapter refuses oversized and non-snapshot files', async () => {
    await withTempDir(async (directory) => {
        const adapter = createStorageAdapter('folder', { folder: directory }, '');
        fs.writeFileSync(path.join(directory, SNAPSHOT_FILE_NAME), '{"format":"plaintext"}');
        await assert.rejects(adapter.read(), /Expected an encrypted/);
        fs.writeFileSync(path.join(directory, SNAPSHOT_FILE_NAME), 'x'.repeat(3 * 1024 * 1024));
        await assert.rejects(adapter.read(), /Invalid storage file/);
        await assert.rejects(createStorageAdapter('folder', { folder: path.join(directory, 'missing') }, '').read(), /ENOENT/);
    });
});

test('storage settings refuse insecure URLs, embedded credentials and argument injection', () => {
    const rejects = [
        ['webdav', { url: 'http://example.org/a', username: 'x' }, /HTTPS/],
        ['webdav', { url: 'https://user:pass@example.org/a', username: 'x' }, /HTTPS/],
        ['webdav', { url: 'https://example.org/a?x=1', username: 'x' }, /HTTPS/],
        ['webdav', { url: 'https://example.org/a', username: 'a:b' }, /colon/],
        ['sftp', { host: '-oProxyCommand=x', remotePath: '/a' }, /simple SSH alias/],
        ['sftp', { host: 'server', remotePath: '/a/../b' }, /simple SSH alias/],
        ['sftp', { host: 'server', remotePath: '/a b' }, /simple SSH alias/],
        ['sftp', { host: 'server', remotePath: 'relative' }, /simple SSH alias/],
        ['sftp', { host: 'server', remotePath: '/dir/' }, /simple SSH alias/],
        ['gist', { gistId: 'https://example.org' }, /Invalid gist/],
        ['folder', { folder: 'relative/folder' }, /absolute folder/],
        ['s3', { endpoint: 'https://s3.example.com/path', region: 'r', bucket: 'bucket', object: 'a', access: 'A' }, /root endpoint/],
        ['s3', { endpoint: 'https://s3.example.com', region: 'r', bucket: 'bucket', object: '../a', access: 'A' }, /Invalid S3/],
        ['s3', { endpoint: 'https://s3.example.com', region: 'r', bucket: 'Bad_Bucket', object: 'a', access: 'A' }, /Invalid S3/],
        ['php', {}, /Unknown synchronization provider/],
        ['__proto__', {}, /Unknown synchronization provider/],
    ];
    for (const [provider, input, error] of rejects) {
        assert.throws(() => normalizeProviderConfig(provider, input), error, provider + ' ' + JSON.stringify(input));
    }
    assert.deepEqual(normalizeProviderConfig('sftp', { host: 'backup', remotePath: '/home/user/ssh.json', extra: 'dropped' }), {
        host: 'backup',
        remotePath: '/home/user/ssh.json',
    });
});

test('S3 signatures match the AWS Signature Version 4 documentation examples', () => {
    // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
    const config = { region: 'us-east-1', access: 'AKIAIOSFODNN7EXAMPLE' };
    const secret = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    const date = new Date('2013-05-24T00:00:00Z');

    const get = signRequest(config, secret, 'GET', new URL('https://examplebucket.s3.amazonaws.com/test.txt'), undefined, { range: 'bytes=0-9' }, date);
    assert.equal(get.Authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, '
        + 'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, '
        + 'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');

    const put = signRequest(config, secret, 'PUT', new URL('https://examplebucket.s3.amazonaws.com/test%24file.text'), 'Welcome to Amazon S3.', {
        date: 'Fri, 24 May 2013 00:00:00 GMT',
        'x-amz-storage-class': 'REDUCED_REDUNDANCY',
    }, date);
    assert.match(put.Authorization, /Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd$/);

    // Object keys are encoded once, per RFC 3986, with path-style addressing.
    const url = objectUrl({ endpoint: 'https://s3.example.com/', bucket: 'my-bucket', object: "dir/it's $file (1).json" });
    assert.equal(url.pathname, '/my-bucket/dir/it%27s%20%24file%20%281%29.json');
});

test('WebDAV, S3 and GitHub transports send only ciphertext and honour HTTP conflicts', async () => {
    await withFakeHttps(async (queue, requests) => {
        const sealed = await encryptSnapshot(snapshot, 'master');
        const body = JSON.stringify(sealed);
        const webdav = createStorageAdapter('webdav', { url: 'https://example.org/config.json', username: 'alice' }, 'password');
        const s3 = createStorageAdapter('s3', { endpoint: 'https://s3.amazonaws.com/', bucket: 'example-bucket', object: 'a/b', region: 'us-east-1', access: 'AKIDEXAMPLE' }, 'secret');

        for (const adapter of [webdav, s3]) {
            queue.push({ status: 404 });
            const empty = await adapter.read();
            queue.push({ status: 404 }, { status: 201 });
            await adapter.write(sealed, empty);
            const put = requests.at(-1);
            assert.equal(put.method, 'PUT');
            assert.equal(put.headers['if-none-match'], '*');
            assert.equal(put.body, body);

            queue.push({ status: 200, body, headers: { etag: '"a"' } });
            const existing = await adapter.read();
            queue.push({ status: 200, body, headers: { etag: '"a"' } }, { status: 412 });
            await assert.rejects(adapter.write(sealed, existing), /remote changed/);
            assert.equal(requests.at(-1).headers['if-match'], '"a"');

            // Weak ETags cannot protect a replacement.
            queue.push({ status: 200, body, headers: { etag: 'W/"a"' } });
            await assert.rejects(adapter.write(sealed, { ...existing, version: existing.version }), /strong ETag/);
        }
        assert.match(requests[0].headers.Authorization, /^Basic /);
        assert.equal(requests[0].headers['User-Agent'], 'SSH-Organizer');

        const gist = createStorageAdapter('gist', { gistId: 'abcdef' }, 'token');
        queue.push({ status: 200, body: JSON.stringify({ public: false, files: {} }) });
        const empty = await gist.read();
        queue.push({ status: 200, body: JSON.stringify({ public: false, files: {} }) }, { status: 200 });
        await gist.write(sealed, empty);
        assert.equal(requests.at(-1).method, 'PATCH');
        assert.deepEqual(JSON.parse(requests.at(-1).body), { files: { [SNAPSHOT_FILE_NAME]: { content: body } } });
        queue.push({ status: 200, body: JSON.stringify({ public: true, files: {} }) });
        await assert.rejects(gist.read(), /not a public gist/);
        queue.push({ status: 200, body: JSON.stringify({ public: false, files: { [SNAPSHOT_FILE_NAME]: { truncated: true } } }) });
        await assert.rejects(gist.read(), /truncated/);
        queue.push({ status: 301, headers: { location: 'https://elsewhere.example' } });
        await assert.rejects(gist.read(), /HTTP 301/, 'redirects are never followed');
        assert.equal(queue.length, 0);
    });
});

test('HTTPS requests fail cleanly when the connection drops mid-response', async () => {
    await withFakeHttps(async (queue) => {
        queue.push({ status: 200, body: '{"partial":', dropConnection: true });
        await assert.rejects(httpsRequest(new URL('https://example.org/x'), 'GET'), /closed before the response completed/);
    });
});

test('SFTP adapter drives the OpenSSH client with safe arguments and batch commands', { skip: process.platform === 'win32' && 'uses a POSIX shell script as fake sftp' }, async () => {
    await withTempDir(async (directory) => {
        const bin = path.join(directory, 'bin');
        const remote = path.join(directory, 'remote');
        const log = path.join(directory, 'sftp.log');
        fs.mkdirSync(bin);
        fs.mkdirSync(path.join(remote, 'data'), { recursive: true });
        // Minimal stand-in for `sftp -b batchfile`: get, put, rename and -rm on a local folder.
        fs.writeFileSync(path.join(bin, 'sftp'), [
            '#!/bin/sh',
            'echo "$@" >> "$FAKE_SFTP_LOG"',
            'batch="$2"',
            'cat "$batch" >> "$FAKE_SFTP_LOG"',
            'while read -r command first second; do',
            '  case "$command" in',
            '    get) [ -f "$FAKE_REMOTE$first" ] || { echo "File \\"$first\\" not found." >&2; exit 1; }; cp "$FAKE_REMOTE$first" "$second" ;;',
            '    put) cp "$first" "$FAKE_REMOTE$second" ;;',
            '    rename) [ -n "$FAKE_RENAME_FAILS" ] && { echo "rename failed" >&2; exit 1; }; mv "$FAKE_REMOTE$first" "$FAKE_REMOTE$second" ;;',
            '    -rm) rm -f "$FAKE_REMOTE$first" ;;',
            '  esac',
            'done < "$batch"',
        ].join('\n'), { mode: 0o755 });

        const sshConfig = path.join(directory, 'ssh_config');
        fs.writeFileSync(sshConfig, 'Host backup\n');
        const savedEnv = { PATH: process.env.PATH };
        process.env.PATH = bin + path.delimiter + process.env.PATH;
        process.env.FAKE_SFTP_LOG = log;
        process.env.FAKE_REMOTE = remote;
        try {
            const adapter = createStorageAdapter('sftp', normalizeProviderConfig('sftp', { host: 'backup', remotePath: '/data/ssh.json' }), undefined, { sshConfigFile: sshConfig });
            const empty = await adapter.read();
            assert.equal(empty.data, null, 'a missing remote file means nothing is stored yet');

            const sealed = await encryptSnapshot(snapshot, 'master');
            await adapter.write(sealed, empty);
            assert.deepEqual(await decryptSnapshot(JSON.parse(fs.readFileSync(path.join(remote, 'data', 'ssh.json'), 'utf8')), 'master'), snapshot);
            assert.deepEqual(fs.readdirSync(path.join(remote, 'data')), ['ssh.json'], 'temporary upload was renamed');

            const logged = fs.readFileSync(log, 'utf8');
            assert.match(logged, /^-b \S+ -oBatchMode=yes -oStrictHostKeyChecking=yes -oConnectTimeout=10 -F \S+ssh_config backup$/m);
            assert.match(logged, /^put snapshot \/data\/ssh\.json\.[0-9a-f-]+\.tmp$/m);

            // A failed rename removes the uploaded temporary file again.
            const current = await adapter.read();
            process.env.FAKE_RENAME_FAILS = '1';
            await assert.rejects(adapter.write(sealed, current), /SFTP operation failed: rename failed/);
            assert.deepEqual(fs.readdirSync(path.join(remote, 'data')), ['ssh.json']);
        } finally {
            process.env.PATH = savedEnv.PATH;
            delete process.env.FAKE_SFTP_LOG;
            delete process.env.FAKE_REMOTE;
            delete process.env.FAKE_RENAME_FAILS;
        }
    });
});
