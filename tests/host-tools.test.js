'use strict';
// Saved command questions, SSH key setup helpers, the connection test and What's New.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { commandQuestions, fillQuestions, buildRemoteCommand, isSecretName, requireCommandList } = require('../src/commands/saved-commands');
const { buildSshTerminalCommand } = require('../src/ssh/terminal');
const { readPublicKey, installKeyCommand, listKeyPairs, newKeyFile, PUBLIC_KEY_PATTERN } = require('../src/commands/key-commands');
const { runConnectionTest, formatReport, parseSshG, keyHasPassphrase, explainLogin } = require('../src/ssh/connection-test');
const { releasesBetween, compareVersions, RELEASES } = require('../src/whats-new');
const { sshTool } = require('../src/utils/process');

const PUBLIC_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGq3d0Y4k0j1Yy8m0Z0lQf8m8v6b0aJm1uR3fY8wq9Xk web (SSH Organizer)';

function tempDirectory() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-organizer-tools-'));
}

test('saved commands: questions with defaults, secret names, sudo and the ending', () => {
    assert.deepEqual(commandQuestions('journalctl -u {{service:nginx}} -n {{lines:100}} {{service}} {{api_key}}'), [
        { name: 'service', defaultValue: 'nginx', secret: false },
        { name: 'lines', defaultValue: '100', secret: false },
        { name: 'api_key', defaultValue: undefined, secret: true },
    ]);
    assert.deepEqual(['password', 'db_token', 'apikey', 'API_KEY', 'pubkey', 'key_name', 'secret'].map(isSecretName), [true, true, true, true, false, false, true]);
    assert.equal(fillQuestions('tail -n {{lines:100}} {{file}}', { lines: '20', file: '/var/log/x' }), 'tail -n 20 /var/log/x');
    assert.equal(buildRemoteCommand({ command: 'systemctl restart {{unit}}', root: true }, { unit: 'nginx' }), "sudo sh -c 'systemctl restart nginx'");
    assert.throws(() => buildRemoteCommand({ command: 'echo {{x}}' }, { x: 'a\nb' }), /single lines/);
    assert.deepEqual(requireCommandList([{ name: ' A ', command: ' ls ', root: true, after: 'close' }, { name: 'B', command: 'pwd', root: false, after: 'stay' }, { name: '', command: '' }]),
        [{ name: 'A', command: 'ls', root: true, after: 'close' }, { name: 'B', command: 'pwd' }]);

    const closing = buildSshTerminalCommand({ alias: 'web', command: 'uptime', stay: false });
    assert.match(closing.shellArgs.at(-1), /^eval 'uptime'; status=\$\?; printf .*exit code %s.*; read -r _$/);
    assert.match(buildSshTerminalCommand({ alias: 'web', command: 'uptime' }).shellArgs.at(-1), /exec "\$SHELL" -l$/);
});

test('SSH keys: public keys are validated, installed once, and new files never overwrite', () => {
    const directory = tempDirectory();
    try {
        fs.writeFileSync(path.join(directory, 'id_ed25519'), 'private');
        fs.writeFileSync(path.join(directory, 'id_ed25519.pub'), PUBLIC_KEY + '\n');
        fs.writeFileSync(path.join(directory, 'lonely'), 'private without public key');
        fs.writeFileSync(path.join(directory, 'bad'), 'private');
        fs.writeFileSync(path.join(directory, 'bad.pub'), "ssh-ed25519 AAAA x'; rm -rf ~; echo '");
        assert.deepEqual(listKeyPairs(directory).map((file) => path.basename(file)), ['bad', 'id_ed25519']);
        assert.equal(readPublicKey(path.join(directory, 'id_ed25519')), PUBLIC_KEY);
        assert.throws(() => readPublicKey(path.join(directory, 'bad')), /unexpected format/);
        assert.throws(() => readPublicKey(path.join(directory, 'lonely')), /not found/);
        assert.ok(PUBLIC_KEY_PATTERN.test('ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ=='));

        const command = installKeyCommand(PUBLIC_KEY);
        assert.match(command, /^umask 077; mkdir -p ~\/\.ssh && touch ~\/\.ssh\/authorized_keys && \{ grep -qxF '/);
        assert.equal(command.split("'" + PUBLIC_KEY + "'").length, 3, 'the key is quoted, for the check and for the append');

        fs.writeFileSync(path.join(directory, 'id_ed25519_web'), 'taken');
        assert.equal(path.basename(newKeyFile('web', directory)), 'id_ed25519_web-2');
        assert.equal(path.basename(newKeyFile('a/b', directory)), 'id_ed25519_a_b');
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
    assert.equal(sshTool('ssh', 'ssh-keygen'), 'ssh-keygen');
    assert.equal(sshTool('/opt/openssh/bin/ssh', 'ssh-add'), path.join('/opt/openssh/bin', 'ssh-add'));
});

test('a key\'s passphrase is recognized without decrypting it', { skip: !hasSshKeygen() && 'ssh-keygen is not installed' }, () => {
    const directory = tempDirectory();
    try {
        const plain = path.join(directory, 'plain');
        const locked = path.join(directory, 'locked');
        childProcess.execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-f', plain, '-N', '']);
        childProcess.execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-f', locked, '-N', 'correct horse']);
        assert.equal(keyHasPassphrase(fs.readFileSync(plain, 'utf8')), false);
        assert.equal(keyHasPassphrase(fs.readFileSync(locked, 'utf8')), true);
        assert.equal(keyHasPassphrase('-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n'), true);
        assert.equal(keyHasPassphrase('not a key'), undefined);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

function hasSshKeygen() {
    try {
        childProcess.execFileSync('ssh-keygen', ['-?'], { stdio: 'ignore' });
        return true;
    } catch (error) {
        return error.code !== 'ENOENT';
    }
}

/** Fake ssh, ssh-add and ssh-keygen for the connection test. */
function fakeTools({ sshG = 'hostname 203.0.113.5\nuser deploy\nport 22\nidentityfile ~/.ssh/id_test\n', agent = { code: 2 }, known = true, login = { code: 0 } } = {}) {
    const calls = [];
    const run = async (file, args) => {
        calls.push([file, ...args]);
        if (file === 'ssh' && args.includes('-G')) return { code: 0, stdout: sshG, stderr: '' };
        if (file === 'ssh-add') return { stdout: '', stderr: '', ...agent };
        if (file === 'ssh-keygen') return known ? { code: 0, stdout: '# Host found\n203.0.113.5 ssh-ed25519 AAAA\n', stderr: '' } : { code: 1, stdout: '', stderr: '' };
        return { stdout: '', stderr: '', ...login };
    };
    return { run, calls };
}

function keyFiles({ exists = true, mode = 0o600, contents = '' } = {}) {
    return {
        existsSync: () => exists,
        statSync: () => ({ mode }),
        readFileSync: () => contents,
    };
}

const baseOptions = (overrides) => ({
    alias: 'web',
    ssh: 'ssh',
    sshKeygen: 'ssh-keygen',
    sshAdd: 'ssh-add',
    configuredIdentityFile: '~/.ssh/id_test',
    lookup: async () => '203.0.113.5',
    probe: async () => ({ status: 'up', ms: 12 }),
    platform: 'linux',
    files: keyFiles(),
    ...overrides,
});

test('connection test: every step passes for a working host, read-only and without asking', async () => {
    const { run, calls } = fakeTools();
    const updates = [];
    const steps = await runConnectionTest(baseOptions({ run, onStep: (current) => updates.push(current) }));
    assert.deepEqual(steps.map((step) => [step.id, step.status]), [
        ['config', 'ok'], ['resolve', 'ok'], ['port', 'ok'], ['key', 'ok'], ['agent', 'info'], ['hostKey', 'ok'], ['login', 'ok'],
    ]);
    assert.equal(steps[0].detail, 'deploy@203.0.113.5:22');
    assert.equal(steps[1].detail, '203.0.113.5 is an IP address.');
    const login = calls.find((call) => call.includes('BatchMode=yes'));
    assert.deepEqual(login, ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-T', 'web', 'exit', '0']);
    assert.ok(updates.length > 7, 'the panel sees each step start and finish');
    assert.match(formatReport('web', steps, new Date(0)), /^SSH Organizer connection test for web \(1970-01-01T00:00:00.000Z\)\n\n\[ok\] Read the SSH configuration: deploy@203\.0\.113\.5:22\n/);
});

test('connection test: each kind of failure names its cause and offers its fix', async () => {
    const statuses = (steps) => Object.fromEntries(steps.map((step) => [step.id, [step.status, ...(step.fixes || [])]]));

    // Unreadable key file and a changed host key.
    let tools = fakeTools({ known: false, login: { code: 255, stderr: '@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@' } });
    let steps = await runConnectionTest(baseOptions({ run: tools.run, files: keyFiles({ mode: 0o644 }) }));
    assert.deepEqual(statuses(steps).key, ['fail', 'makePrivate']);
    assert.deepEqual(statuses(steps).hostKey, ['warn', 'connectTerminal']);
    assert.deepEqual(statuses(steps).login, ['fail', 'forgetHostKey']);
    assert.equal(steps.find((step) => step.id === 'login').knownName, '203.0.113.5');

    // Missing key file; a passphrase key that is not in the agent.
    steps = await runConnectionTest(baseOptions({ run: fakeTools().run, files: keyFiles({ exists: false }) }));
    assert.deepEqual(statuses(steps).key, ['fail', 'setUpKey']);
    tools = fakeTools({ agent: { code: 1 }, login: { code: 255, stderr: 'deploy@203.0.113.5: Permission denied (publickey).' } });
    steps = await runConnectionTest(baseOptions({ run: tools.run, files: keyFiles({ contents: '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n' }) }));
    assert.deepEqual(statuses(steps).agent, ['warn', 'addToAgent']);
    assert.deepEqual(statuses(steps).login, ['fail', 'setUpKey', 'addToAgent']);

    // Too many keys.
    tools = fakeTools({ agent: { code: 0, stdout: '256 SHA256:a one\n256 SHA256:b two\n' }, login: { code: 255, stderr: 'Received disconnect: Too many authentication failures' } });
    steps = await runConnectionTest(baseOptions({ run: tools.run }));
    assert.equal(steps.find((step) => step.id === 'agent').detail, 'The agent holds 2 keys.');
    assert.deepEqual(statuses(steps).login, ['fail', 'identitiesOnly']);

    // Name not found: the later steps are skipped.
    steps = await runConnectionTest(baseOptions({
        run: fakeTools({ sshG: 'hostname nowhere.invalid\nport 22\n' }).run,
        lookup: async () => { throw new Error('ENOTFOUND'); },
    }));
    assert.deepEqual(steps.map((step) => step.status), ['ok', 'fail', 'skip', 'skip', 'skip', 'skip', 'skip']);

    // Port refused.
    steps = await runConnectionTest(baseOptions({ run: fakeTools().run, probe: async () => ({ status: 'down', ms: 3, error: 'ECONNREFUSED' }) }));
    assert.match(steps.find((step) => step.id === 'port').detail, /Nothing listens on port 22/);

    // A jump host: this computer does not reach the server itself.
    steps = await runConnectionTest(baseOptions({ run: fakeTools({ sshG: 'hostname 10.0.0.5\nport 2222\nproxyjump bastion\nidentityfile ~/.ssh/id_test\n' }).run }));
    assert.deepEqual(steps.slice(0, 3).map((step) => step.status), ['ok', 'skip', 'skip']);
    assert.equal(steps[0].detail.endsWith('through bastion'), true);

    // ssh cannot read the configuration.
    steps = await runConnectionTest(baseOptions({ run: async () => ({ code: 255, stdout: '', stderr: 'config line 3: Bad configuration option' }) }));
    assert.deepEqual(steps.map((step) => step.status), ['fail', 'skip', 'skip', 'skip', 'skip', 'skip', 'skip']);
    assert.match(steps[0].detail, /Bad configuration option/);
});

test('connection test helpers: ssh -G output and login messages', () => {
    assert.deepEqual(parseSshG('user root\nidentityfile ~/.ssh/a\nidentityfile ~/.ssh/b\nport 22\n'), { user: 'root', identityfile: ['~/.ssh/a', '~/.ssh/b'], port: '22' });
    assert.equal(explainLogin({ code: 255, stderr: 'ssh: connect to host x port 22: Connection timed out' }, {}).detail, 'The server did not answer.');
    assert.match(explainLogin({ code: 1, stderr: 'something odd\n' }, {}).detail, /ssh said: something odd/);
    assert.equal(explainLogin({ code: null, timedOut: true, stderr: '' }, {}).status, 'fail');
});

test('What\'s New shows releases newer than the last version, once', () => {
    assert.ok(compareVersions('0.10.0', '0.9.9') > 0);
    assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
    const newest = RELEASES[0].version;
    assert.deepEqual(releasesBetween('0.2.0', newest).map((release) => release.version), [newest]);
    assert.deepEqual(releasesBetween(newest, newest), [], 'nothing new after showing it');
    assert.deepEqual(releasesBetween('0.2.0', '0.2.5'), [], 'features of a later version are not shown early');
    assert.deepEqual(releasesBetween(undefined, newest).map((release) => release.version), [newest]);
    for (const release of RELEASES) {
        for (const feature of release.features) assert.ok(feature.command || feature.page, feature.title);
    }
});
