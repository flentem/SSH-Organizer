'use strict';
// Icons, providers, disabled hosts, filter chips and group counts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { suggestHostIcon, isValidHostIcon, isValidGroupIcon, defaultIconColor, HOST_ICONS } = require('../src/organization/host-icons');
const { detectProvider } = require('../src/organization/providers');
const { buildSidebarRows } = require('../src/organization/tree');
const { buildHostCatalog } = require('../src/organization/catalog');
const { validateSnapshot } = require('../src/organization/snapshot');
const { readDisabledHosts, readHostAliases, readConnectionTargets } = require('../src/ssh/config-reader');
const { disableHostBlock, enableHostBlock, removeDisabledHostBlock, changeHostBlock } = require('../src/ssh/config-writer');

function withConfig(contents, run) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-organizer-features-'));
    const file = path.join(directory, 'config');
    fs.writeFileSync(file, contents);
    try {
        return run(file);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

test('icons are suggested from whole words of the alias, display name or hostname', () => {
    assert.equal(suggestHostIcon({ alias: 'db-1' }), 'database');
    assert.equal(suggestHostIcon({ alias: 'prod.postgres01' }), 'database');
    assert.equal(suggestHostIcon({ alias: 'dbadmin' }), undefined, 'a word must match whole');
    assert.equal(suggestHostIcon({ alias: 'web01' }), 'globe', 'digits separate words');
    assert.equal(suggestHostIcon({ alias: 'store-bastion' }), 'shield');
    assert.equal(suggestHostIcon({ alias: 'pi-hole' }), 'network');
    assert.equal(suggestHostIcon({ alias: 'proxmox' }), 'monitor');
    assert.equal(suggestHostIcon({ alias: 'nas' }), 'storage');
    assert.equal(suggestHostIcon({ alias: 'box', label: 'GitLab' }), 'git');
    assert.equal(suggestHostIcon({ alias: 'box', label: 'GitLab runner' }), 'tools', 'earlier kinds win: a runner is CI');
    assert.equal(suggestHostIcon({ alias: 'box', hostname: 'mail.example.com' }), 'mail');
    assert.equal(suggestHostIcon({ alias: 'nas', hostname: 'web.example.com' }), 'storage', 'the alias counts before the hostname');
    assert.equal(suggestHostIcon({ alias: 'x', hostname: '203.0.113.5' }), undefined);
    assert.ok(HOST_ICONS.every(isValidHostIcon));
    assert.equal(isValidHostIcon('folder'), false);
    assert.equal(isValidGroupIcon('folder'), true);
    assert.equal(isValidHostIcon('<svg>'), false);
    assert.equal(defaultIconColor('database'), '#fb923c');
    assert.equal(defaultIconColor('server'), undefined, 'neutral icons keep the theme color');
});

test('providers are recognized from the HostName alone, without lookups', () => {
    assert.equal(detectProvider('78.47.234.113'), 'Hetzner');
    assert.equal(detectProvider('static.1.2.3.4.clients.your-server.de'), 'Hetzner');
    assert.equal(detectProvider('ec2-3-120-4-21.eu-central-1.compute.amazonaws.com'), 'AWS');
    assert.equal(detectProvider('54.10.1.1'), 'AWS');
    assert.equal(detectProvider('54.37.1.1'), 'OVH', 'the more specific block wins');
    assert.equal(detectProvider('142.93.10.30'), 'DigitalOcean');
    assert.equal(detectProvider('192.168.1.10'), 'LAN');
    assert.equal(detectProvider('10.0.1.15'), 'LAN');
    assert.equal(detectProvider('nas'), 'LAN', 'a single name is on the local network');
    assert.equal(detectProvider('printer.local'), 'LAN');
    assert.equal(detectProvider('100.101.102.103'), 'Tailscale');
    assert.equal(detectProvider('laptop.tail1234.ts.net'), 'Tailscale');
    assert.equal(detectProvider('fd7a:115c:a1e0::1'), 'Tailscale');
    assert.equal(detectProvider('web.example.com'), undefined);
    assert.equal(detectProvider('1.1.1.1'), undefined);
    assert.equal(detectProvider('999.1.1.1'), undefined, 'not an address');
    assert.equal(detectProvider(undefined), undefined);
});

test('snapshots carry host and group icons and the new saved command options; unknown values are refused', () => {
    const snapshot = validateSnapshot({
        groups: [{ id: 'g', name: 'Group', icon: 'home' }],
        hosts: { web: { group: 'g', icon: 'globe', commands: [{ name: 'Logs', command: 'journalctl -u {{service}}', root: true, after: 'close' }] } },
        targets: {},
    });
    assert.equal(snapshot.groups[0].icon, 'home');
    assert.equal(snapshot.hosts.web.icon, 'globe');
    assert.deepEqual(snapshot.hosts.web.commands, [{ name: 'Logs', command: 'journalctl -u {{service}}', root: true, after: 'close' }]);
    assert.throws(() => validateSnapshot({ groups: [], hosts: { web: { icon: 'evil' } }, targets: {} }), /Invalid host metadata/);
    assert.throws(() => validateSnapshot({ groups: [{ id: 'g', name: 'G', icon: 1 }], hosts: {}, targets: {} }), /Invalid group/);
    assert.throws(() => validateSnapshot({ groups: [], hosts: { web: { commands: [{ name: 'x', command: 'y', after: 'reboot' }] } }, targets: {} }), /Invalid host metadata/);
});

test('disabling comments out exactly one Host block; enabling restores the file byte for byte', () => {
    const original = 'Host a\n    HostName a.example\n\n# web servers\nhost web.1\n    HostName 203.0.113.5\n    User root\n    Port 2222\nHost *\n    User x\n';
    withConfig(original, (file) => {
        disableHostBlock(file, 'web.1');
        const disabled = fs.readFileSync(file, 'utf8');
        assert.match(disabled, /^#ssh-organizer-disabled host web\.1$/m);
        assert.deepEqual(readHostAliases(file).hosts, ['a'], 'ssh no longer sees the host');
        assert.equal(readConnectionTargets(file)['web.1'], undefined);
        assert.deepEqual({ ...readDisabledHosts(file) }, { 'web.1': { hostname: '203.0.113.5', user: 'root', port: 2222 } });
        assert.throws(() => changeHostBlock(file, 'web.1', { hostname: 'x.example' }), /exactly one standalone Host block/);

        enableHostBlock(file, 'web.1');
        assert.equal(fs.readFileSync(file, 'utf8'), original);
        assert.throws(() => enableHostBlock(file, 'web.1'), /exactly one disabled Host block/);

        // Two neighboring disabled hosts stay two blocks.
        disableHostBlock(file, 'a');
        disableHostBlock(file, 'web.1');
        enableHostBlock(file, 'a');
        assert.deepEqual(readHostAliases(file).hosts, ['a']);
        enableHostBlock(file, 'web.1');
        assert.equal(fs.readFileSync(file, 'utf8'), original);

        disableHostBlock(file, 'a');
        removeDisabledHostBlock(file, 'a');
        // Like deleting a host, the lines up to the next Host line go too.
        assert.equal(fs.readFileSync(file, 'utf8'), original.slice(original.indexOf('host web.1')));
        assert.ok(fs.readdirSync(path.dirname(file)).some((name) => name.includes('backup')), 'every change is backed up');
    });
});

test('rows: icons, providers, details, disabled hosts, missing keys and group counts', () => {
    const organizer = {
        groups: [{ id: 'shop', name: 'Shop', icon: 'cloud' }, { id: 'db', name: 'Databases', parent: 'shop' }],
        hosts: {
            'db-1': { group: 'db', tags: ['prod'] },
            'web-1': { group: 'shop', icon: 'server', color: '#ff0000', favorite: true },
            old: { group: 'shop' },
            ci: {},
        },
    };
    const catalog = buildHostCatalog({
        sshAliases: ['db-1', 'web-1', 'ci'],
        organizedHosts: organizer.hosts,
        remoteTargets: {},
        localTargets: { 'db-1': { hostname: '10.0.0.5', user: 'postgres' }, 'web-1': { hostname: '78.47.1.1' }, ci: { hostname: '3.3.3.3' } },
        localOptions: { ci: { identityFile: '~/.ssh/ci_key', identityFileCount: 1 }, 'web-1': { identityFile: '~/.ssh/%h', identityFileCount: 1 } },
        disabledHosts: { old: { hostname: '198.51.100.9' } },
        keyFileExists: () => false,
    });
    const status = { 'db-1': 'down', 'web-1': 'up' };
    const build = (preferences = {}, filters) => buildSidebarRows({
        organizer, catalog, filter: '', filters, preferences: { favorites: true, inheritColors: true, ...preferences }, reachability: (alias) => status[alias],
    });
    const { rows, facets } = build();
    const shop = rows.find((row) => row.type === 'group');
    assert.deepEqual([shop.icon, shop.hostCount, shop.upCount, shop.downCount, shop.disabledCount], ['cloud', 3, 1, 1, 1]);
    const databases = shop.children.find((row) => row.type === 'group');
    assert.deepEqual([databases.hostCount, databases.downCount], [1, 1]);
    const db = databases.children[0];
    assert.deepEqual([db.icon, db.iconColor, db.provider, db.reachable, db.ownColor], ['database', '#fb923c', 'LAN', 'down', undefined]);
    const web = shop.children.find((row) => row.alias === 'web-1');
    assert.deepEqual([web.icon, web.ownIcon, web.ownColor, web.provider, web.favorite, web.keyMissing], ['server', 'server', '#ff0000', 'Hetzner', true, undefined],
        'key paths with OpenSSH tokens are not checked');
    const old = shop.children.find((row) => row.alias === 'old');
    assert.deepEqual([old.disabled, old.missing, old.target.hostname], [true, false, '198.51.100.9']);
    const ci = rows.find((row) => row.alias === 'ci');
    assert.equal(ci.keyMissing, '~/.ssh/ci_key');
    assert.deepEqual(facets.providers, [{ name: 'AWS', hosts: 1 }, { name: 'Hetzner', hosts: 1 }, { name: 'LAN', hosts: 1 }]);
    assert.deepEqual(facets.groups, [{ id: 'shop', name: 'Shop', hosts: 3 }]);
    assert.deepEqual(facets.tags, [{ name: 'prod', hosts: 1 }]);

    assert.equal(build({ autoIcons: false }).rows.find((row) => row.type === 'group').children.find((row) => row.type === 'group').children[0].icon, undefined,
        'automatic icons can be turned off');

    // Chips: any within a kind, all across kinds; the list is flat while filtering.
    const aliases = (filters) => build({}, filters).rows.map((row) => row.alias);
    assert.deepEqual(aliases({ providers: ['LAN', 'AWS'] }).sort(), ['ci', 'db-1']);
    assert.deepEqual(aliases({ providers: ['LAN', 'AWS'], groups: ['shop'] }), ['db-1']);
    assert.deepEqual(aliases({ tags: ['prod'] }), ['db-1']);
    assert.deepEqual(build({}, { groups: ['unknown'] }).rows.map((row) => row.id), build().rows.map((row) => row.id), 'unknown groups are ignored');

    // Search also finds users and providers.
    const search = (filter) => buildSidebarRows({ organizer, catalog, filter, preferences: { favorites: true } }).rows.map((row) => row.alias);
    assert.deepEqual(search('hetzner'), ['web-1']);
    assert.deepEqual(search('postgres'), ['db-1']);
});
