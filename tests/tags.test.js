'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { requireTagDefinitions, saveTagDefinitions, toggleTag, tagUsage } = require('../src/organization/tags');
const { validateSnapshot, hashSnapshot } = require('../src/organization/snapshot');

test('tag definitions: validated, renamed and removed on every host', () => {
    assert.deepEqual(requireTagDefinitions([{ name: ' #PHP8 ', color: '#60A5FA' }, { name: '', color: '#000000' }]), [{ name: 'php8', color: '#60a5fa' }]);
    assert.throws(() => requireTagDefinitions([{ name: 'a', color: '#000000' }, { name: 'A', color: '#111111' }]), /each name once/);
    assert.throws(() => requireTagDefinitions([{ name: 'bad tag', color: '#000000' }]), /Tag names/);
    assert.throws(() => requireTagDefinitions([{ name: 'ok', color: 'red' }]), /Tag names/);

    const organizer = {
        groups: [],
        tags: [{ name: 'php8', color: '#111111' }, { name: 'old', color: '#222222' }],
        hosts: { web: { tags: ['php8', 'old', 'free'] }, db: { tags: ['old'] }, mail: {} },
    };
    saveTagDefinitions(organizer, requireTagDefinitions([{ name: 'php-8', color: '#333333', previous: 'php8' }, { name: 'new', color: '#444444' }]));
    assert.deepEqual(organizer.tags, [{ name: 'php-8', color: '#333333' }, { name: 'new', color: '#444444' }]);
    assert.deepEqual(organizer.hosts.web.tags, ['php-8', 'free'], 'renamed, and the removed "old" tag is gone');
    assert.equal(organizer.hosts.db.tags, undefined);
    assert.deepEqual(tagUsage(organizer), { 'php-8': 1, free: 1 });
});

test('toggling a tag on several hosts adds it to all, or removes it when all have it', () => {
    const organizer = { groups: [], tags: [], hosts: { a: { tags: ['x'] }, b: {} } };
    toggleTag(organizer, ['a', 'b'], 'x');
    assert.deepEqual([organizer.hosts.a.tags, organizer.hosts.b.tags], [['x'], ['x']]);
    toggleTag(organizer, ['a', 'b'], 'x');
    assert.deepEqual([organizer.hosts.a.tags, organizer.hosts.b.tags], [undefined, undefined]);
    toggleTag(organizer, ['new-host'], 'y');
    assert.deepEqual(organizer.hosts['new-host'].tags, ['y']);
    assert.throws(() => toggleTag(organizer, ['a'], 'Not Valid'), /Invalid tag/);
});

test('snapshots without tag definitions are unchanged, so upgrading causes no sync change', () => {
    const before = validateSnapshot({ groups: [], hosts: { web: {} }, targets: {} });
    assert.equal('tags' in before, false);
    assert.equal(hashSnapshot(validateSnapshot({ groups: [], hosts: { web: {} }, targets: {}, tags: [] })), hashSnapshot(before));
    assert.deepEqual(validateSnapshot({ groups: [], hosts: {}, targets: {}, tags: [{ name: 'php8', color: '#60A5FA' }] }).tags, [{ name: 'php8', color: '#60a5fa' }]);
    assert.throws(() => validateSnapshot({ groups: [], hosts: {}, targets: {}, tags: [{ name: 'x', color: 'javascript:' }] }), /Invalid tags/);
});
