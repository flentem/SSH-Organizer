'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { checkSshConfig } = require('../src/ssh/config-check');

function withConfig(contents, mode, run) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-organizer-check-'));
    try {
        const file = path.join(directory, 'config');
        fs.writeFileSync(file, contents, { mode });
        fs.chmodSync(file, mode);
        return run(file, directory);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

test('a clean configuration has no problems', () => {
    withConfig('Host web\n    HostName web.example.com\n    IdentityFile ~/.ssh/id_%d_none\n\nHost *\n    ServerAliveInterval 30\n', 0o600, (file) => {
        assert.deepEqual(checkSshConfig(file), []);
    });
});

test('finds duplicate hosts, Host * overrides, missing includes and key files', () => {
    withConfig('', 0o600, (_, directory) => {
        const key = path.join(directory, 'existing_key');
        fs.writeFileSync(key, '');
        const contents = [
            `Include ${path.join(directory, 'missing.conf')}`,
            `Include ${path.join(directory, '*.conf')}`,
            'Host *',
            '    User root',
            'Host web',
            '    HostName web.example.com',
            '    User deploy',
            `    IdentityFile ${key}`,
            `    IdentityFile ${path.join(directory, 'missing_key')}`,
            'Host other WEB',
            '    HostName other.example.com',
        ].join('\n');
        withConfig(contents, 0o600, (file) => {
            const issues = checkSshConfig(file).map((issue) => [issue.line + 1, issue.severity, issue.message.split(/[.(]/)[0]]);
            assert.deepEqual(issues, [
                [1, 'warning', `Include points to ${path.join(directory, 'missing')}`],
                [2, 'warning', `Include points to ${path.join(directory, '*')}`],
                [3, 'warning', 'Host * comes before other Host blocks, so its User setting overrides theirs '],
                [9, 'warning', `Key file ${path.join(directory, 'missing_key')} does not exist`],
                [10, 'warning', 'Host WEB is also defined on line 5'],
            ]);
        });
    });
});

test('a configuration other users can write to is an error', { skip: process.platform === 'win32' && 'POSIX permissions' }, () => {
    withConfig('Host web\n    HostName web.example.com\n', 0o664, (file) => {
        const [issue] = checkSshConfig(file);
        assert.equal(issue.severity, 'error');
        assert.match(issue.message, /Bad owner or permissions.*chmod 600/);
    });
});
