'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { moveHost, forgetHost, removeGroup, renameGroup, setNodeColor, groupPath } = require('../src/organization/grouping');
const { validateSnapshot } = require('../src/organization/snapshot');

const neverCalled = () => assert.fail('no group should be created');

test('grouping two hosts creates an unnamed group; ungrouping dissolves it and keeps metadata', () => {
    const organizer = { groups: [], hosts: { a: { color: '#abcdef', folders: ['/www'] }, b: { favorite: true } } };
    assert.equal(moveHost(organizer, 'a', { type: 'host', host: 'b' }, () => 'new'), 'new');
    assert.equal(organizer.hosts.a.group, 'new');
    assert.equal(organizer.hosts.b.group, 'new');
    assert.equal(validateSnapshot({ ...organizer, targets: {} }).groups[0].automatic, true);

    moveHost(organizer, 'a', null, neverCalled);
    assert.equal(organizer.groups.length, 0);
    assert.equal(organizer.hosts.a.group, null);
    assert.equal(organizer.hosts.b.group, null);
    assert.equal(organizer.hosts.a.color, '#abcdef');
    assert.deepEqual(organizer.hosts.a.folders, ['/www']);
    assert.equal(organizer.hosts.b.favorite, true);
});

test('grouping inside a named parent, preserving named groups, ignoring self and same-group drops', () => {
    const organizer = { groups: [{ id: 'p', name: 'Production', parent: null }], hosts: { a: {}, b: { group: 'p' }, c: { group: 'p' } } };
    assert.equal(moveHost(organizer, 'a', { type: 'host', host: 'a' }, neverCalled), null);
    moveHost(organizer, 'a', { type: 'host', host: 'b' }, () => 'new');
    assert.equal(organizer.groups[1].parent, 'p');
    assert.equal(moveHost(organizer, 'a', { type: 'host', host: 'b' }, neverCalled), null);
    moveHost(organizer, 'a', null, neverCalled);
    assert.equal(organizer.hosts.b.group, 'p');
    assert.equal(organizer.groups.length, 1);
    moveHost(organizer, 'b', null, neverCalled);
    moveHost(organizer, 'c', null, neverCalled);
    assert.equal(organizer.groups.length, 1, 'named groups are never dissolved');
});

test('renamed or parent groups are not dissolved, and dissolving can be turned off', () => {
    const organizer = { groups: [], hosts: { a: {}, b: {} } };
    moveHost(organizer, 'a', { type: 'host', host: 'b' }, () => 'g');
    renameGroup(organizer, 'g', 'Unnamed group');
    moveHost(organizer, 'a', null, neverCalled);
    assert.equal(organizer.groups.length, 1, 'a renamed group is deliberate, even with the default name');

    const second = { groups: [], hosts: { a: {}, b: {} } };
    moveHost(second, 'a', { type: 'host', host: 'b' }, () => 'g');
    moveHost(second, 'a', null, neverCalled, false);
    assert.equal(second.groups.length, 1);
});

test('forgetting a host dissolves the automatic group it leaves behind', () => {
    const organizer = { groups: [], hosts: { a: {}, b: {} } };
    moveHost(organizer, 'a', { type: 'host', host: 'b' }, () => 'g');
    forgetHost(organizer, 'a');
    assert.equal(organizer.hosts.a, undefined);
    assert.equal(organizer.groups.length, 0);
    assert.equal(organizer.hosts.b.group, null);
    forgetHost(organizer, 'unknown');
});

test('removing a group moves its hosts and subgroups to the parent', () => {
    const organizer = {
        groups: [{ id: 'top', name: 'Top', parent: null }, { id: 'mid', name: 'Mid', parent: 'top' }, { id: 'leaf', name: 'Leaf', parent: 'mid' }],
        hosts: { a: { group: 'mid' } },
    };
    assert.equal(groupPath(organizer, organizer.groups[2]), 'Top / Mid / Leaf');
    removeGroup(organizer, 'mid');
    assert.deepEqual(organizer.groups.map((group) => [group.id, group.parent]), [['top', null], ['leaf', 'top']]);
    assert.equal(organizer.hosts.a.group, 'top');
});

test('colors can be set and cleared for groups, hosts and folders', () => {
    const organizer = { groups: [{ id: 'g', name: 'G' }], hosts: { a: { folders: ['/srv'] } } };
    setNodeColor(organizer, { type: 'group', id: 'g' }, '#111111');
    setNodeColor(organizer, { type: 'host', host: 'a' }, '#222222');
    setNodeColor(organizer, { type: 'folder', host: 'a', folder: '/srv' }, '#333333');
    setNodeColor(organizer, { type: 'folder', host: 'a', folder: '/srv' }, '#444444');
    assert.equal(organizer.groups[0].color, '#111111');
    assert.equal(organizer.hosts.a.color, '#222222');
    assert.deepEqual(organizer.hosts.a.folderColors, [{ path: '/srv', color: '#444444' }]);
    setNodeColor(organizer, { type: 'folder', host: 'a', folder: '/srv' }, undefined);
    assert.deepEqual(organizer.hosts.a.folderColors, []);
});

test('connection warnings: nearest group up the hierarchy wins; validated in snapshots', () => {
    const { connectionWarningFor, setGroupWarning } = require('../src/organization/grouping');
    const { validateSnapshot } = require('../src/organization/snapshot');
    const organizer = {
        groups: [{ id: 'acme', name: 'Acme', warning: 'caution' }, { id: 'prod', name: 'Production', parent: 'acme' }, { id: 'home', name: 'Home' }],
        hosts: { web: { group: 'prod' }, nas: { group: 'home' }, loose: {} },
    };
    assert.equal(connectionWarningFor(organizer, 'web').level, 'caution', 'inherited from Acme');
    setGroupWarning(organizer, 'prod', 'danger');
    assert.deepEqual(connectionWarningFor(organizer, 'web'), { level: 'danger', group: organizer.groups[1] });
    assert.equal(connectionWarningFor(organizer, 'nas'), null);
    assert.equal(connectionWarningFor(organizer, 'loose'), null);
    setGroupWarning(organizer, 'prod', null);
    assert.equal(Object.hasOwn(organizer.groups[1], 'warning'), false);

    assert.equal(validateSnapshot({ groups: organizer.groups, hosts: {}, targets: {} }).groups[0].warning, 'caution');
    assert.throws(() => validateSnapshot({ groups: [{ id: 'g', name: 'G', warning: 'red' }], hosts: {}, targets: {} }), /Invalid group/);
});

test('moveGroup reorders siblings, nests groups and never creates cycles', () => {
    const { moveGroup } = require('../src/organization/grouping');
    const organizer = {
        groups: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C', parent: 'a' }, { id: 'd', name: 'D', parent: 'c' }],
        hosts: {},
    };
    const order = () => organizer.groups.map((group) => group.id + (group.parent ? '<' + group.parent : '')).join(' ');
    assert.equal(moveGroup(organizer, 'b', { position: 'before', targetId: 'a' }), true);
    assert.equal(order(), 'b a c<a d<c');
    assert.equal(moveGroup(organizer, 'a', { position: 'inside', targetId: 'd' }), false, 'not into its own subgroup');
    assert.equal(moveGroup(organizer, 'a', { position: 'after', targetId: 'a' }), false, 'not next to itself');
    assert.equal(order(), 'b a c<a d<c');
    assert.equal(moveGroup(organizer, 'd', { position: 'after', targetId: 'b' }), true);
    assert.equal(order(), 'b d a c<a');
    assert.equal(moveGroup(organizer, 'b', { position: 'inside', targetId: 'c' }), true);
    assert.equal(order(), 'd a c<a b<c');
    assert.equal(moveGroup(organizer, 'b', { position: 'root' }), true);
    assert.equal(order(), 'd a c<a b');
});
