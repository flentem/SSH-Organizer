'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decodeText, parsePuttySessions, parseMobaXtermSessions } = require('../src/import/parsers');
const { prepareImport, aliasFromName } = require('../src/import/prepare-import');

test('PuTTY sessions from reg query output and from a UTF-16 .reg export', () => {
    const queried = [
        '',
        'HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings',
        '    HostName    REG_SZ    ',
        '',
        'HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Web%20Server',
        '    HostName    REG_SZ    deploy@web.example.com',
        '    PortNumber    REG_DWORD    0x8ae',
        '    Protocol    REG_SZ    ssh',
        '    PublicKeyFile    REG_SZ    C:\\keys\\web.ppk',
        '',
        'HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\router',
        '    HostName    REG_SZ    192.0.2.1',
        '    Protocol    REG_SZ    telnet',
    ].join('\r\n');
    assert.deepEqual(parsePuttySessions(queried), [{ name: 'Web Server', hostname: 'web.example.com', user: 'deploy', port: 2222, groupPath: [] }]);

    const exported = [
        'Windows Registry Editor Version 5.00',
        '',
        '[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\db]',
        '"HostName"="db.example.com"',
        '"UserName"="admin"',
        '"PortNumber"=dword:00000016',
        '',
    ].join('\r\n');
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(exported, 'utf16le')]);
    assert.deepEqual(parsePuttySessions(decodeText(utf16)), [{ name: 'db', hostname: 'db.example.com', user: 'admin', port: 22, groupPath: [] }]);
});

test('MobaXterm SSH bookmarks with folders; other session types are skipped', () => {
    const text = [
        '[Bookmarks]',
        'SubRep=',
        'ImgNum=42',
        'loose=#109#0%loose.example.com%22%%%-1%-1%%%22%%0%0%0',
        '[Bookmarks_1]',
        'SubRep=Customers\\Acme',
        'ImgNum=41',
        'acme web=#109#0%web.acme.example%2222%deploy%%-1%-1%%%22%%0%0%0%%%-1%0%0%0%%1080%%0%0%1#MobaFont%10%0%0%0%15',
        'acme desktop=#91#4%rdp.acme.example%3389%admin%%-1',
        '[Passwords]',
        'deploy@web.acme.example=secret-that-must-be-ignored',
    ].join('\r\n');
    assert.deepEqual(parseMobaXtermSessions(text), [
        { name: 'loose', hostname: 'loose.example.com', port: 22, groupPath: [] },
        { name: 'acme web', hostname: 'web.acme.example', user: 'deploy', port: 2222, groupPath: ['Customers', 'Acme'] },
    ]);
});

test('imported sessions get unique, valid aliases; existing and invalid hosts are skipped', () => {
    assert.equal(aliasFromName('Web Server (Acme)'), 'Web-Server-Acme');
    assert.equal(aliasFromName('Café'), 'Cafe');
    assert.equal(aliasFromName('---', 'x.example.com'), 'x.example.com');
    assert.equal(aliasFromName('-oProxyCommand=x'), 'oProxyCommand-x');

    const result = prepareImport([
        { name: 'web', hostname: 'web.example.com', user: 'deploy', groupPath: [] },
        { name: 'web', hostname: 'web2.example.com', groupPath: ['A'] },
        { name: 'again', hostname: 'WEB.example.com', user: 'deploy', port: 22, groupPath: [] },
        { name: 'bad', hostname: 'bad host;rm -rf', groupPath: [] },
        { name: 'known', hostname: 'db.example.com', groupPath: [] },
    ], ['Web'], { db: { hostname: 'db.example.com' } });
    assert.deepEqual(result.hosts.map((host) => host.alias), ['web-2', 'web-3']);
    assert.equal(result.invalid, 1);
    assert.equal(result.existing, 2);
});
