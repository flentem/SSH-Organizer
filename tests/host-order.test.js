'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hostComparator, placeHosts } = require('../src/organization/host-order');

const hosts = {
    zeta: { added: 3000 },
    alpha: { added: 1000 },
    mid: { added: 2000, order: 0 },
    legacyEarly: {},
    legacyLate: { order: 1 },
    remoteOnly: {},
};
const metadataOf = (alias) => hosts[alias] || {};
const positions = new Map([['legacyEarly', 0], ['legacyLate', 5]]);
const sorted = (order) => Object.keys(hosts).sort(hostComparator(order, metadataOf, (alias) => alias, positions));

test('name order is alphabetical by display name', () => {
    assert.deepEqual(sorted('name'), ['alpha', 'legacyEarly', 'legacyLate', 'mid', 'remoteOnly', 'zeta']);
});

test('newest and oldest use the creation date, then the SSH config position for older hosts', () => {
    assert.deepEqual(sorted('newest'), ['zeta', 'mid', 'alpha', 'legacyLate', 'legacyEarly', 'remoteOnly']);
    assert.deepEqual(sorted('oldest'), ['remoteOnly', 'legacyEarly', 'legacyLate', 'alpha', 'mid', 'zeta']);
});

test('custom order: placed hosts first, the rest by name', () => {
    assert.deepEqual(sorted('custom'), ['mid', 'legacyLate', 'alpha', 'legacyEarly', 'remoteOnly', 'zeta']);
});

test('placing hosts before or after another renumbers the group', () => {
    const organizer = { hosts: { a: {}, b: {}, c: {}, d: {} } };
    placeHosts(organizer, ['a', 'b', 'c', 'd'], ['d'], { relativeTo: 'a', place: 'before' });
    assert.deepEqual(['a', 'b', 'c', 'd'].map((alias) => organizer.hosts[alias].order), [1, 2, 3, 0]);
    placeHosts(organizer, ['d', 'a', 'b', 'c'], ['d', 'a'], { relativeTo: 'c', place: 'after' });
    assert.deepEqual(['b', 'c', 'd', 'a'].map((alias) => organizer.hosts[alias].order), [0, 1, 2, 3]);
    placeHosts(organizer, ['b'], ['new'], { relativeTo: 'missing', place: 'before' });
    assert.equal(organizer.hosts.new.order, 1, 'unknown reference: at the end');
});
