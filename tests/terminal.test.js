'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const { buildSshTerminalCommand, quoteForPosixShell } = require('../src/ssh/terminal');

test('ssh is started directly with the alias as a separate argument', () => {
    assert.deepEqual(buildSshTerminalCommand({ alias: 'web-01' }), { shellPath: 'ssh', shellArgs: ['web-01'] });
    const defaultConfig = path.join(os.homedir(), '.ssh', 'config');
    assert.deepEqual(buildSshTerminalCommand({ alias: 'web-01', configFile: defaultConfig }).shellArgs, ['web-01']);
    assert.deepEqual(buildSshTerminalCommand({ alias: 'web-01', configFile: '/custom/config', sshPath: '/opt/ssh' }),
        { shellPath: '/opt/ssh', shellArgs: ['-F', '/custom/config', 'web-01'] });
});

test('aliases that look like options are refused', () => {
    assert.throws(() => buildSshTerminalCommand({ alias: '-oProxyCommand=touch /tmp/x' }), /Invalid SSH alias/);
    assert.throws(() => buildSshTerminalCommand({ alias: 'a b' }), /Invalid SSH alias/);
});

test('a folder becomes a quoted remote cd, so quotes and $ cannot break out', () => {
    const { shellArgs } = buildSshTerminalCommand({ alias: 'web-01', folder: "/var/www/it's $(whoami)" });
    assert.deepEqual(shellArgs.slice(0, 2), ['-t', 'web-01']);
    assert.equal(shellArgs[2], `cd '/var/www/it'\\''s $(whoami)' && exec "$SHELL" -l`);
    assert.equal(quoteForPosixShell("a'b"), `'a'\\''b'`);
    assert.throws(() => buildSshTerminalCommand({ alias: 'web-01', folder: 'relative/path' }), /Invalid remote folder/);
    assert.throws(() => buildSshTerminalCommand({ alias: 'web-01', folder: '/a\nb' }), /Invalid remote folder/);
});

test('a saved command runs through eval, then the remote shell stays open', () => {
    const { shellArgs } = buildSshTerminalCommand({ alias: 'web', command: "tail -f /var/log/x.log # it's fine" });
    assert.deepEqual(shellArgs, ['-t', 'web', `eval 'tail -f /var/log/x.log # it'\\''s fine'; exec "$SHELL" -l`]);
    assert.throws(() => buildSshTerminalCommand({ alias: 'web', command: 'a\nb' }), /Invalid command/);
    assert.throws(() => buildSshTerminalCommand({ alias: 'web', command: '  ' }), /Invalid command/);
});

test('a port forward listens on 127.0.0.1 only and fails loudly if the port is taken', () => {
    assert.deepEqual(buildSshTerminalCommand({ alias: 'db', forward: { localPort: 15432, remoteHost: 'localhost', remotePort: 5432 } }).shellArgs,
        ['-N', '-o', 'ExitOnForwardFailure=yes', '-L', '127.0.0.1:15432:localhost:5432', 'db']);
    assert.equal(buildSshTerminalCommand({ alias: 'db', forward: { localPort: 8080, remoteHost: '2001:db8::1', remotePort: 80 } }).shellArgs[4], '127.0.0.1:8080:[2001:db8::1]:80');
    for (const forward of [{ localPort: 0, remoteHost: 'x', remotePort: 1 }, { localPort: 1, remoteHost: 'a b', remotePort: 1 }, { localPort: 1, remoteHost: 'x', remotePort: 70000 }]) {
        assert.throws(() => buildSshTerminalCommand({ alias: 'db', forward }), /Invalid port forward/);
    }
});
