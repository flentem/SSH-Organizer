'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSidebarRows, nodeId } = require('../src/organization/tree');
const { buildHostCatalog } = require('../src/organization/catalog');

const organizer = {
    groups: [
        { id: 'prod', name: 'Production', color: '#ff0000' },
        { id: 'web', name: 'Web', parent: 'prod' },
    ],
    hosts: {
        'web-1': { group: 'web', favorite: true, label: 'Web One', folders: ['/var/www'] },
        'db-1': { group: 'prod', color: '#00ff00' },
        laptop: {},
    },
};
const catalog = buildHostCatalog({
    sshAliases: ['web-1', 'db-1', 'laptop', 'unorganized'],
    organizedHosts: organizer.hosts,
    remoteTargets: { remote: { hostname: 'remote.example.com' } },
    localTargets: { 'web-1': { hostname: 'web1.example.com', user: 'deploy' } },
});
const build = (overrides = {}) => buildSidebarRows({
    organizer,
    catalog,
    filter: '',
    preferences: { favorites: true, inheritColors: true },
    ...overrides,
});
const summary = (rows) => rows.map((row) => [row.type, row.label, summary(row.children)]);

test('hierarchy: favorites first, then groups, then hosts sorted by display name', () => {
    const { rows, nodesById } = build();
    assert.deepEqual(summary(rows), [
        ['favorites', 'Favorites', [['host', 'Web One', [['folder', '/var/www', []]]]]],
        ['group', 'Production', [
            ['group', 'Web', [['host', 'Web One', [['folder', '/var/www', []]]]]],
            ['host', 'db-1', []],
        ]],
        ['host', 'laptop', []],
        ['host', 'remote', []],
        ['host', 'unorganized', []],
    ]);
    const webOne = rows[0].children[0];
    assert.equal(webOne.id, nodeId({ type: 'host', host: 'web-1' }));
    assert.equal(webOne.description, 'web-1');
    assert.deepEqual(webOne.target, { hostname: 'web1.example.com', user: 'deploy' });
    assert.equal(webOne.groupId, 'web');
    assert.deepEqual(nodesById.get(webOne.id), { type: 'host', host: 'web-1' });
    const remote = rows.find((row) => row.alias === 'remote');
    assert.equal(remote.missing, true, 'synchronized hosts without a local SSH entry are marked');
});

test('colors: own color first, then inherited from ancestor groups unless disabled', () => {
    const { rows } = build();
    const production = rows[1];
    const web = production.children[0];
    assert.equal(production.color, '#ff0000');
    assert.equal(web.color, '#ff0000', 'subgroup inherits');
    assert.equal(web.children[0].color, '#ff0000', 'host inherits through two levels');
    assert.equal(web.children[0].children[0].color, '#ff0000', 'folder inherits');
    assert.equal(production.children[1].color, '#00ff00', 'own color wins');

    const { rows: plain } = build({ preferences: { favorites: true, inheritColors: false } });
    assert.equal(plain[1].children[0].color, undefined);
    assert.equal(plain[1].children[0].children[0].color, undefined);
});

test('search is flat and matches aliases, hostnames, labels, folders and group paths', () => {
    const search = (filter) => build({ filter }).rows.map((row) => row.alias);
    assert.deepEqual(search('web one'), ['web-1']);
    assert.deepEqual(search('web1.example'), ['web-1']);
    assert.deepEqual(search('/var/www'), ['web-1']);
    assert.deepEqual(search('production / web'), ['web-1']);
    assert.deepEqual(search('production'), ['db-1', 'web-1'], 'sorted by display name: "db-1" before "Web One"');
    assert.deepEqual(search('remote.example'), ['remote']);
    assert.deepEqual(search('nothing-matches'), []);
});

test('favorites section can be hidden', () => {
    const { rows } = build({ preferences: { favorites: false, inheritColors: true } });
    assert.equal(rows[0].type, 'group');
});

test('recent: most recent first, only existing hosts, limited, and optional', () => {
    const recentHosts = ['db-1', 'deleted-host', 'web-1', 'laptop', 'unorganized', 'remote', 'web-1'];
    const { rows } = build({ recentHosts });
    assert.deepEqual(rows.map((row) => row.type), ['favorites', 'recent', 'group', 'host', 'host', 'host']);
    const recent = rows[1];
    assert.equal(recent.label, 'Recent');
    assert.equal(recent.id, nodeId({ type: 'recent' }));
    assert.deepEqual(recent.children.map((row) => row.alias), ['db-1', 'web-1', 'laptop', 'unorganized', 'remote']);

    assert.equal(build({ recentHosts, preferences: { favorites: true, showRecent: false, inheritColors: true } }).rows[1].type, 'group');
    assert.equal(build({ recentHosts: ['deleted-host'] }).rows[1].type, 'group', 'hidden when no recent host exists');
    assert.ok(build({ recentHosts, filter: 'web' }).rows.every((row) => row.type === 'host'), 'search shows a flat list');
});

test('search: "#tag" filters by tag prefix; plain text also matches tags', () => {
    const tagged = { ...organizer, hosts: { ...organizer.hosts, laptop: { tags: ['php8', 'personal'] }, 'db-1': { group: 'prod', tags: ['mysql'] } } };
    const aliases = (filter) => build({ organizer: tagged, filter }).rows.map((row) => row.alias);
    assert.deepEqual(aliases('#php'), ['laptop']);
    assert.deepEqual(aliases('#my'), ['db-1']);
    assert.deepEqual(aliases('#prod'), [], 'a tag search does not match group names');
    assert.deepEqual(aliases('personal'), ['laptop']);
    assert.deepEqual(build({ organizer: tagged }).rows.find((row) => row.alias === 'laptop').tags, ['php8', 'personal']);
});

test('tag filters: exact for known tags, prefix while typing, several tags and text combined', () => {
    const tagged = {
        ...organizer,
        tags: [{ name: 'php', color: '#111111' }],
        hosts: { ...organizer.hosts, laptop: { tags: ['php', 'acme'] }, 'db-1': { group: 'prod', tags: ['php8', 'acme'] }, 'web-1': { group: 'web', tags: ['acme'] } },
    };
    const aliases = (filter) => build({ organizer: tagged, filter }).rows.map((row) => row.alias).sort();
    assert.deepEqual(aliases('#php'), ['laptop'], '"php" is a tag, so it does not match "php8"');
    assert.deepEqual(aliases('#php8'), ['db-1']);
    assert.deepEqual(aliases('#ac'), ['db-1', 'laptop', 'web-1'], 'prefix while typing');
    assert.deepEqual(aliases('#acme #php8'), ['db-1'], 'all tags must match');
    assert.deepEqual(aliases('#acme laptop'), ['laptop'], 'tags and text combined');
    assert.deepEqual(aliases('#acme production'), ['db-1', 'web-1'], 'text also matches the group path');
});
