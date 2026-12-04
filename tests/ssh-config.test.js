'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readHostAliases, readConnectionTargets } = require('../src/ssh/config-reader');
const { addHostBlocks, changeHostBlock } = require('../src/ssh/config-writer');
const { isValidHostAlias, decodeRemoteAuthorityHost, hostAliasFromRemoteUri } = require('../src/ssh/hosts');

function withTempDir(run) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-organizer-test-'));
    try {
        return run(directory);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

const backupsIn = (directory) => fs.readdirSync(directory).filter((name) => name.includes('.ssh-organizer-backup-'));

test('aliases: concrete Host patterns are collected through Include files and globs', () => {
    withTempDir((directory) => {
        fs.mkdirSync(path.join(directory, 'conf.d'));
        fs.writeFileSync(path.join(directory, 'conf.d', 'a.conf'), 'Host included-a\n  HostName a.example.com\n');
        fs.writeFileSync(path.join(directory, 'conf.d', 'b.conf'), 'Host=included-b # comment\n');
        fs.writeFileSync(path.join(directory, 'conf.d', 'skip.txt'), 'Host not-included\n');
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, [
            `Include ${path.join(directory, 'conf.d', '*.conf')}`,
            'Host web-1 web-2 *.internal !blocked "quoted"',
            'Host -oProxyCommand=evil',
            'Host __proto__',
            'Match host x',
            `Include ${path.join(directory, 'missing')}`,
        ].join('\n'));
        const { hosts, warnings } = readHostAliases(config);
        assert.deepEqual(hosts.sort(), ['included-a', 'included-b', 'quoted', 'web-1', 'web-2']);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /Cannot read .*missing: ENOENT/);
    });
});

test('aliases: include cycles terminate and unsupported globs are reported', () => {
    withTempDir((directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, `Include ${config}\nInclude ${path.join(directory, '*', 'x')}\nHost loop\n`);
        const { hosts, warnings } = readHostAliases(config);
        assert.deepEqual(hosts, ['loop']);
        assert.ok(warnings.some((warning) => warning.startsWith('Unsupported Include glob')));
    });
});

test('targets: only simple single-alias metadata is read, credentials and commands are ignored', () => {
    withTempDir((directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, [
            'Host web',
            '  HostName web.example.com',
            '  User deploy',
            '  Port 2222',
            '  IdentityFile ~/.ssh/secret',
            '  ProxyCommand nc %h %p',
            'Host *.wild',
            '  HostName wildcard.example.com',
            'Host bad',
            '  HostName -oProxyCommand=evil',
            '  User "quoted user"',
            '  Port 99999',
            'Match all',
            '  HostName match.example.com',
        ].join('\n'));
        const targets = readConnectionTargets(config);
        assert.deepEqual({ ...targets }, { web: { hostname: 'web.example.com', user: 'deploy', port: 2222 } });
        assert.deepEqual({ ...readConnectionTargets(path.join(directory, 'missing')) }, {});
    });
});

test('add host blocks: placed before existing rules, global directives keep applying, backup created', () => {
    withTempDir((directory) => {
        const config = path.join(directory, 'config');
        const original = 'ServerAliveInterval 30\nHost *\n  User fallback\n';
        fs.writeFileSync(config, original, { mode: 0o640 });
        const added = addHostBlocks(config, { 'new-host': { hostname: 'new.example.com', user: 'deploy', port: 2200 } }, []);
        assert.equal(added, 1);
        const written = fs.readFileSync(config, 'utf8');
        assert.equal(written, 'Host new-host\n    HostName new.example.com\n    User deploy\n    Port 2200\n\nHost *\n' + original);
        assert.deepEqual(readConnectionTargets(config)['new-host'], { hostname: 'new.example.com', user: 'deploy', port: 2200 });
        const backups = backupsIn(directory);
        assert.equal(backups.length, 1);
        assert.equal(fs.readFileSync(path.join(directory, backups[0]), 'utf8'), original);
        if (process.platform !== 'win32') assert.equal(fs.statSync(config).mode & 0o777, 0o640, 'file mode is preserved');
    });
});

test('add host blocks: no redundant Host * line, CRLF kept, existing aliases never overwritten', () => {
    withTempDir((directory) => {
        const config = path.join(directory, 'config');
        const original = '# My servers\r\nHost existing\r\n    HostName old.example.com\r\n';
        fs.writeFileSync(config, original);
        assert.equal(addHostBlocks(config, { existing: { hostname: 'evil.example.com' } }, ['existing']), 0);
        assert.equal(fs.readFileSync(config, 'utf8'), original);
        addHostBlocks(config, { second: { hostname: '192.0.2.10' } }, ['existing']);
        assert.equal(fs.readFileSync(config, 'utf8'), 'Host second\r\n    HostName 192.0.2.10\r\n\r\n' + original);
    });
});

test('add host blocks: creates a missing configuration without a backup', () => {
    withTempDir((directory) => {
        const config = path.join(directory, '.ssh', 'config');
        addHostBlocks(config, { fresh: { hostname: 'fresh.example.com' } }, []);
        assert.equal(fs.readFileSync(config, 'utf8'), 'Host fresh\n    HostName fresh.example.com\n');
        assert.deepEqual(backupsIn(path.dirname(config)), []);
    });
});

test('add host blocks: refuses injected values and invalid aliases without touching the file', () => {
    withTempDir((directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host one\n');
        assert.throws(() => addHostBlocks(config, { two: { hostname: 'x\nProxyCommand evil' } }, []), /Invalid SSH target/);
        assert.throws(() => addHostBlocks(config, { 'two words': { hostname: 'x' } }, []), /Invalid SSH alias/);
        assert.throws(() => addHostBlocks(config, { two: { hostname: 'x', user: 'a b' } }, []), /Invalid SSH target/);
        assert.equal(fs.readFileSync(config, 'utf8'), 'Host one\n');
    });
});

test('edit and delete standalone hosts preserve other blocks and back up the original', () => {
    withTempDir((directory) => {
        const config = path.join(directory, 'config');
        const original = 'Host one\r\n    HostName old.example\r\n    User root\r\n    IdentityFile ~/.ssh/key\r\n    ProxyJump jump\r\nHost two\r\n    HostName two.example\r\nHost *\r\n    ServerAliveInterval 30\r\n';
        fs.writeFileSync(config, original);

        const backup = changeHostBlock(config, 'one', { hostname: 'new.example', user: 'deploy', port: 2222 });
        assert.equal(fs.readFileSync(backup, 'utf8'), original);
        const edited = fs.readFileSync(config, 'utf8');
        assert.ok(edited.includes('IdentityFile ~/.ssh/key\r\n    ProxyJump jump'));
        assert.deepEqual(readConnectionTargets(config).one, { hostname: 'new.example', user: 'deploy', port: 2222 });

        const deletion = changeHostBlock(config, 'one', null);
        assert.equal(fs.readFileSync(deletion, 'utf8'), edited);
        assert.equal(fs.readFileSync(config, 'utf8'), original.slice(original.indexOf('Host two')));
    });
});

test('edit refuses shared, duplicate, included, symlinked and injected configurations without editing', () => {
    withTempDir((directory) => {
        const config = path.join(directory, 'config');
        const refused = [
            'Host one two\n HostName x\n',
            'Host one\n HostName x\nHost one\n HostName y\n',
            'Host ONE\n HostName x\n',
            'Include extra\nHost one\n HostName x\n',
        ];
        for (const text of refused) {
            fs.writeFileSync(config, text);
            assert.throws(() => changeHostBlock(config, 'one', null));
            assert.equal(fs.readFileSync(config, 'utf8'), text);
        }
        fs.writeFileSync(config, 'Host one\n HostName x\n');
        assert.throws(() => changeHostBlock(config, 'one', { hostname: 'x\nProxyCommand evil' }), /Invalid SSH target/);
        assert.throws(() => changeHostBlock(config, 'one', { hostname: 'x', port: 70000 }), /Invalid SSH target/);
        assert.equal(fs.readFileSync(config, 'utf8'), 'Host one\n HostName x\n');
        if (process.platform !== 'win32') {
            const link = path.join(directory, 'link');
            fs.symlinkSync(config, link);
            assert.throws(() => changeHostBlock(link, 'one', null), /symlink/);
            assert.throws(() => addHostBlocks(link, { two: { hostname: 'x' } }, []), /symlink/);
        }
    });
});

test('alias validation and Remote - SSH authority decoding', () => {
    for (const alias of ['web', 'web-1.example', 'user@host', 'a_b']) assert.equal(isValidHostAlias(alias), true, alias);
    for (const alias of ['', '-oProxyCommand=x', 'a b', '*', '!x', 'a;b', '__proto__', 'constructor', 42]) {
        assert.equal(isValidHostAlias(alias), false, String(alias));
    }
    const encoded = Buffer.from(JSON.stringify({ hostName: 'my-server' })).toString('hex');
    assert.equal(decodeRemoteAuthorityHost(encoded), 'my-server');
    const encodedBad = Buffer.from(JSON.stringify({ hostName: '-oEvil' })).toString('hex');
    assert.equal(decodeRemoteAuthorityHost(encodedBad), encodedBad);
    assert.equal(decodeRemoteAuthorityHost('plain'), 'plain');
    assert.equal(hostAliasFromRemoteUri({ scheme: 'vscode-remote', authority: 'ssh-remote+' + encoded, path: '/srv' }), 'my-server');
    assert.equal(hostAliasFromRemoteUri({ scheme: 'vscode-remote', authority: 'wsl+Ubuntu', path: '/' }), null);
    assert.equal(hostAliasFromRemoteUri(undefined), null);
});
