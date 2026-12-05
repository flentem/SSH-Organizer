'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateSnapshot, hashSnapshot } = require('../src/organization/snapshot');

const snapshot = {
    groups: [{ id: 'dev', name: 'Development', parent: null, color: '#4ade80' }],
    hosts: {
        example: { group: 'dev', favorite: true, folders: ['/srv/site'], folderColors: [{ path: '/srv/site', color: '#123456' }] },
    },
    targets: { example: { hostname: 'example.org', user: 'developer', port: 22 } },
};
const copy = () => JSON.parse(JSON.stringify(snapshot));

test('validation keeps organizer metadata and strips unknown fields, including credential directives', () => {
    const input = copy();
    input.targets.example.IdentityFile = '/secret';
    input.targets.example.ProxyCommand = 'evil';
    input.hosts.example.password = 'secret';
    input.hosts.example.folderColors[0].extra = 'x';
    input.groups[0].script = 'x';
    input.extra = 'secret';
    assert.deepEqual(validateSnapshot(input), snapshot);
});

test('validation rejects malformed or dangerous snapshots', () => {
    const cases = [
        [{ ...copy(), groups: [{ id: 'a', name: 'A', parent: 'a' }] }, /hierarchy/],
        [{ ...copy(), groups: [{ id: 'a', name: 'A', parent: 'b' }, { id: 'b', name: 'B', parent: 'a' }] }, /hierarchy/],
        [{ ...copy(), groups: [{ id: 'a', name: 'A', parent: 'missing' }] }, /hierarchy/],
        [{ ...copy(), groups: [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }] }, /Invalid group/],
        [{ ...copy(), groups: [{ id: 'a', name: '' }] }, /Invalid group/],
        [{ ...copy(), groups: [{ id: 'a', name: 'x\ny' }] }, /Invalid group/],
        [{ ...copy(), hosts: JSON.parse('{"__proto__":{}}') }, /Invalid host/],
        [{ ...copy(), hosts: { '-oProxyCommand=x': {} } }, /Invalid host/],
        [{ ...copy(), hosts: { example: { group: 'missing' } } }, /Invalid host/],
        [{ ...copy(), hosts: { example: { color: 'red; background:url(x)' } } }, /Invalid host/],
        [{ ...copy(), hosts: { example: { folders: ['relative/path'] } } }, /Invalid host/],
        [{ ...copy(), hosts: { example: { favorite: 'yes' } } }, /Invalid host/],
        [{ ...copy(), targets: { example: { hostname: 'x\nProxyCommand evil' } } }, /Invalid SSH target/],
        [{ ...copy(), targets: { example: { hostname: '-oProxyCommand=x' } } }, /Invalid SSH target/],
        [{ ...copy(), targets: { example: { hostname: 'x', user: 'a b' } } }, /Invalid SSH target/],
        [{ ...copy(), targets: { example: { hostname: 'x', port: 0 } } }, /Invalid SSH target/],
        [{ ...copy(), targets: { 'bad alias': { hostname: 'x' } } }, /Invalid SSH target/],
        [{ groups: {}, hosts: {}, targets: {} }, /Invalid sync data/],
        [null, /Invalid sync data/],
        [[], /Invalid sync data/],
    ];
    for (const [input, error] of cases) assert.throws(() => validateSnapshot(input), error, JSON.stringify(input));
});

test('hashes do not depend on key order', () => {
    assert.equal(hashSnapshot({ b: 2, a: 1 }), hashSnapshot({ a: 1, b: 2 }));
    assert.equal(hashSnapshot({ a: { y: 1, x: [1, 2] } }), hashSnapshot({ a: { x: [1, 2], y: 1 } }));
    assert.notEqual(hashSnapshot({ a: [1, 2] }), hashSnapshot({ a: [2, 1] }));
});

test('host notes and links: multi-line notes, only http(s) links', () => {
    const { validateSnapshot, isValidLink, isValidNote } = require('../src/organization/snapshot');
    const valid = validateSnapshot({ groups: [], targets: {}, hosts: { web: { note: 'Line 1\nLine 2\tend', link: 'https://admin.example.com/login?x=1' } } });
    assert.deepEqual(valid.hosts.web, { note: 'Line 1\nLine 2\tend', link: 'https://admin.example.com/login?x=1' });
    for (const link of ['javascript:alert(1)', 'file:///etc/passwd', 'vscode://command/x', 'https://exa mple.com', 'not a url', 'x'.repeat(3000)]) {
        assert.equal(isValidLink(link), false, link);
        assert.throws(() => validateSnapshot({ groups: [], targets: {}, hosts: { web: { link } } }), /Invalid host metadata/);
    }
    assert.equal(isValidNote('a\u0000b'), false);
    assert.equal(isValidNote('x'.repeat(2001)), false);
});

test('tags: lowercase words, unique, at most 20', () => {
    const { validateSnapshot, isValidTagList } = require('../src/organization/snapshot');
    const { requireTags } = require('../src/organization/user-input');
    assert.deepEqual(requireTags(' PHP8, #WordPress  client:acme,php8 '), ['php8', 'wordpress', 'client:acme']);
    assert.deepEqual(requireTags(''), []);
    assert.throws(() => requireTags('bad tag!'), /Tags use/);
    assert.throws(() => requireTags(Array.from({ length: 21 }, (_, index) => 't' + index).join(',')), /20 tags/);
    assert.equal(isValidTagList(['a', 'a']), false);
    assert.equal(isValidTagList(['UPPER']), false);
    assert.deepEqual(validateSnapshot({ groups: [], targets: {}, hosts: { web: { tags: ['php8'] } } }).hosts.web, { tags: ['php8'] });
});
