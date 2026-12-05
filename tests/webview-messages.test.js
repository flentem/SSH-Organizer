'use strict';
// The extension host must treat everything a Webview sends as untrusted.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SidebarViewProvider } = require('../src/webviews/sidebar/sidebar-view');
const { SettingsPanel } = require('../src/webviews/settings/settings-panel');
const { createFakeVscode, createWebview } = require('./helpers/fake-vscode');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const rowId = (type, key, folder = '') => JSON.stringify([type, key, folder]);

/** A sidebar with two ungrouped hosts (one with a folder) and one group. */
function createSidebar() {
    const calls = [];
    const organizer = { groups: [{ id: 'g', name: 'Group' }], hosts: { example: { folders: ['/www'] }, other: {} } };
    const app = {
        searchText: '',
        store: {
            readOrganizer: () => JSON.parse(JSON.stringify(organizer)),
            readPreferences: () => ({ favorites: true, inheritColors: true }),
            readRecentHosts: () => [],
            readLastConnected: () => ({}),
        },
        catalog: () => ({ aliases: ['example', 'other'], localAliases: new Set(['example', 'other']), localTargets: {}, remoteTargets: {} }),
        statusDetail: () => '',
        webviewState: () => ({}),
    };
    const sidebar = new SidebarViewProvider(createFakeVscode().vscode, app, {
        runAction: async (...args) => calls.push(['action', ...args]),
        submitForm: async (...args) => calls.push(['form', ...args]),
        moveHosts: async (aliases, target, placement) => {
            calls.push(['move', aliases, target, ...(placement ? [placement] : [])]);
            return 'created-group';
        },
        runBulk: async (...args) => calls.push(['bulk', ...args]),
        moveGroup: async (...args) => calls.push(['moveGroup', ...args]),
        setSort: async (...args) => calls.push(['setSort', ...args]),
    });
    const webview = createWebview();
    sidebar.resolveWebviewView({ webview, onDidDispose() {} });
    return { sidebar, webview, calls, app };
}

test('sidebar HTML loads only nonce-tagged local scripts under a strict CSP', () => {
    const { webview } = createSidebar();
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(webview.html)[1];
    assert.match(csp, /default-src 'none'/);
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)[1];
    const scripts = [...webview.html.matchAll(/<script ([^>]*)>/g)].map((match) => match[1]);
    assert.ok(scripts.length >= 5);
    for (const attributes of scripts) {
        assert.ok(attributes.includes(`nonce="${nonce}"`), attributes);
        assert.match(attributes, /src="vscode-resource:/);
    }
    assert.doesNotMatch(webview.html, /\{\{/, 'every template placeholder is replaced');
    assert.doesNotMatch(webview.html, /\son[a-z]+=/i, 'no inline event handlers');
    assert.equal(webview.options.enableScripts, true);
    assert.equal(webview.options.localResourceRoots.length, 1);
});

test('sidebar messages: only known rows and permitted actions reach the extension', async () => {
    const { webview, calls, app } = createSidebar();
    const host = rowId('host', 'example');
    const folder = rowId('folder', 'example', '/www');
    const group = rowId('group', 'g');

    await webview.receive({ type: 'action', action: 'openCurrent', id: host });
    await webview.receive({ type: 'action', action: 'removeFolder', id: folder });
    await webview.receive({ type: 'action', action: 'syncNow' });
    await webview.receive({ type: 'action', action: 'deleteHost', id: group }); // not allowed for groups
    await webview.receive({ type: 'action', action: 'openCurrent', id: rowId('host', 'unknown') });
    await webview.receive({ type: 'action', action: 'importConfig' }); // not a sidebar toolbar action
    await webview.receive({ type: 'action', action: 'workbench.action.terminal.new' });
    await webview.receive({ type: 'form', action: 'rename', id: host, value: 'Label' });
    await webview.receive({ type: 'form', action: 'newHost', value: { alias: 'x' } });
    await webview.receive({ type: 'form', action: 'editHost', id: folder, value: {} }); // folders cannot be edited
    await webview.receive({ type: 'form', action: 'dragSettings', value: {} }); // removed form
    await webview.receive({ type: 'search', q: 'WEB'.repeat(100) });
    await webview.receive({ type: 'search', q: { toString: 'evil' } });
    await webview.receive(null);
    await webview.receive('ready');
    await settle();

    assert.deepEqual(calls, [
        ['action', 'openCurrent', { type: 'host', host: 'example' }],
        ['action', 'removeFolder', { type: 'folder', host: 'example', folder: '/www' }],
        ['action', 'syncNow'],
        ['form', 'rename', { type: 'host', host: 'example' }, 'Label'],
        ['form', 'newHost', undefined, { alias: 'x' }],
    ]);
    assert.equal(app.searchText, 'web'.repeat(66) + 'we', 'search text is limited and lower-cased');
    assert.deepEqual(webview.messages.filter((m) => m.type === 'formResult'), [{ type: 'formResult', ok: true }, { type: 'formResult', ok: true }]);
});

test('bulk messages: every row must exist and support the action', async () => {
    const { webview, calls } = createSidebar();
    const example = rowId('host', 'example');
    const other = rowId('host', 'other');
    const folder = rowId('folder', 'example', '/www');
    const group = rowId('group', 'g');

    await webview.receive({ type: 'bulk', action: 'move', ids: [example, other, example], value: 'g' });
    await webview.receive({ type: 'bulk', action: 'color', ids: [example, folder, group], value: '#ff0000' });
    await webview.receive({ type: 'bulk', action: 'deleteHost', ids: [example, group] }); // groups cannot be deleted as hosts
    await webview.receive({ type: 'bulk', action: 'editHost', ids: [example, other] }); // not a bulk action
    await webview.receive({ type: 'bulk', action: 'move', ids: [example, rowId('host', 'unknown')], value: null });
    await webview.receive({ type: 'bulk', action: 'move', ids: [] });
    await webview.receive({ type: 'bulk', action: 'move', ids: example });
    await webview.receive({ type: 'bulk', action: 'move', ids: Array(501).fill(example) });
    await settle();

    assert.deepEqual(calls, [
        ['bulk', 'move', [{ type: 'host', host: 'example' }, { type: 'host', host: 'other' }], 'g'],
        ['bulk', 'color', [{ type: 'host', host: 'example' }, { type: 'folder', host: 'example', folder: '/www' }, { type: 'group', id: 'g' }], '#ff0000'],
    ]);
    assert.equal(webview.messages.filter((m) => m.type === 'formResult' && m.ok).length, 2);
    assert.deepEqual(webview.messages.find((m) => m.type === 'data').bulkActions.group, ['copyAsSshConfig', 'color', 'deleteGroup']);
});

test('group drag messages: only group rows and known positions', async () => {
    const { webview, calls } = createSidebar();
    const group = rowId('group', 'g');
    await webview.receive({ type: 'moveGroup', group, target: null, position: 'root' });
    await webview.receive({ type: 'moveGroup', group, target: group, position: 'inside' });
    await webview.receive({ type: 'moveGroup', group: rowId('host', 'example'), target: group, position: 'before' });
    await webview.receive({ type: 'moveGroup', group, target: rowId('host', 'example'), position: 'before' });
    await webview.receive({ type: 'moveGroup', group, target: group, position: 'sideways' });
    await webview.receive({ type: 'moveGroup', group, target: group, position: 'root' });
    await settle();
    assert.deepEqual(calls, [
        ['moveGroup', 'g', { position: 'root' }],
        ['moveGroup', 'g', { position: 'inside', targetId: 'g' }],
    ]);
});

test('drag messages use real group ids and reveal newly created groups', async () => {
    const { webview, calls } = createSidebar();
    const host = rowId('host', 'example');
    await webview.receive({ type: 'move', host, target: null, destinationGroup: 'g' });
    await webview.receive({ type: 'move', host, target: null, destinationGroup: null });
    await webview.receive({ type: 'move', host, target: null, destinationGroup: 'invalid' });
    await webview.receive({ type: 'move', host, target: null, destinationGroup: { id: 'g' } });
    await webview.receive({ type: 'move', host, target: rowId('host', 'other'), independent: false });
    await webview.receive({ type: 'move', host: rowId('group', 'g'), target: null });
    await settle();
    // Custom order: before or after another host, never relative to a moved host itself.
    await webview.receive({ type: 'move', host, target: null, destinationGroup: null, relativeTo: rowId('host', 'other'), place: 'after' });
    await webview.receive({ type: 'move', host, target: null, destinationGroup: null, relativeTo: host, place: 'after' });
    await webview.receive({ type: 'move', host, target: null, destinationGroup: null, relativeTo: rowId('host', 'other'), place: 'inside' });
    await webview.receive({ type: 'move', host, target: null, destinationGroup: null, relativeTo: rowId('group', 'g'), place: 'before' });
    await webview.receive({ type: 'setSort', value: 'newest' });
    await webview.receive({ type: 'setSort', value: { x: 1 } });

    // Several selected hosts: every row must be a host, the target cannot be one of them.
    const other = rowId('host', 'other');
    await webview.receive({ type: 'move', host, hosts: [host, other], target: null, destinationGroup: 'g' });
    await webview.receive({ type: 'move', host, hosts: [host, rowId('group', 'g')], target: null, destinationGroup: null });
    await webview.receive({ type: 'move', host, hosts: [host, other], target: other });
    await webview.receive({ type: 'move', host, hosts: [other], target: null, destinationGroup: null });
    await settle();
    assert.deepEqual(calls, [
        ['move', ['example'], { type: 'group', id: 'g' }],
        ['move', ['example'], null],
        ['move', ['example'], { type: 'host', host: 'other' }],
        ['move', ['example'], null, { relativeTo: 'other', place: 'after' }],
        ['setSort', 'newest'],
        ['move', ['example', 'other'], { type: 'group', id: 'g' }],
    ]);
    assert.ok(webview.messages.some((m) => m.type === 'revealGroup' && m.key === rowId('group', 'created-group')));
});

test('native context menu routes only matching rows and keeps forms in the sidebar', async () => {
    const { sidebar, webview, calls } = createSidebar();
    const context = (type, key, folder) => ({
        webview: 'sshOrganizer',
        webviewSection: 'sshOrganizerRow',
        sshOrganizerKind: type,
        sshOrganizerNode: rowId(type, key, folder),
    });
    const host = context('host', 'example');
    const group = context('group', 'g');
    const folder = context('folder', 'example', '/www');

    await sidebar.runNativeMenuAction('color', host, '#60a5fa');
    await sidebar.runNativeMenuAction('color', group, null);
    await sidebar.runNativeMenuAction('color', folder, '#f87171');
    await sidebar.runNativeMenuAction('open', host);
    await sidebar.runNativeMenuAction('rename', host);
    await sidebar.runNativeMenuAction('color', folder, 'custom');
    assert.deepEqual(calls, [
        ['form', 'color', { type: 'host', host: 'example' }, '#60a5fa'],
        ['form', 'color', { type: 'group', id: 'g' }, null],
        ['form', 'color', { type: 'folder', host: 'example', folder: '/www' }, '#f87171'],
        ['action', 'open', { type: 'host', host: 'example' }],
    ]);
    assert.deepEqual(webview.messages.filter((m) => m.type === 'openForm').map((m) => m.action), ['rename', 'color']);

    await sidebar.runNativeMenuAction('open', group);
    await sidebar.runNativeMenuAction('color', { ...host, webview: 'other' }, null);
    await sidebar.runNativeMenuAction('color', { ...host, sshOrganizerNode: 'missing' }, null);
    await sidebar.runNativeMenuAction('color', { ...host, sshOrganizerKind: 'group' }, null);
    await sidebar.runNativeMenuAction('color', undefined, null);
    assert.equal(calls.length, 4);
});

test('settings tab is reused, routes allowed actions and never returns secrets', async () => {
    const fake = createFakeVscode();
    const calls = [];
    const panel = new SettingsPanel(fake.vscode, {
        getState: () => ({ provider: 'local', interval: 300 }),
        getStatus: () => 'Synced',
        saveSync: async (value) => calls.push(['save', value]),
        testSync: async (value) => calls.push(['test', value]),
        saveDrag: async (value) => calls.push(['drag', value]),
        savePreferences: async (value) => calls.push(['preferences', value]),
        addHost: async (value) => calls.push(['addHost', value]),
        runAction: async (action) => calls.push([action]),
    });
    panel.open();
    const [created] = fake.panels;
    const { webview } = created;
    assert.equal(created.viewType, 'sshOrganizerSettings');
    assert.equal(created.options.enableScripts, true);
    assert.equal(created.options.localResourceRoots.length, 1);
    assert.match(webview.html, /script-src 'nonce-/);

    await webview.receive({ type: 'ready' });
    panel.open('backups');
    panel.open('not-a-page');
    assert.equal(fake.panels.length, 1);
    assert.equal(created.revealed, 2);
    assert.deepEqual(webview.messages.filter((m) => m.type === 'navigate').map((m) => m.page), ['sync', 'backups', 'sync']);

    await webview.receive({ type: 'saveSync', value: { secret: 'never-return-this' } });
    assert.deepEqual(calls[0], ['save', { secret: 'never-return-this' }]);
    assert.ok(!JSON.stringify(webview.messages).includes('never-return-this'));
    await webview.receive({ type: 'testSync', value: { secret: 'test-key' } });
    assert.deepEqual(calls[1], ['test', { secret: 'test-key' }]);

    await webview.receive({ type: 'action', action: 'arbitraryCommand' });
    await webview.receive({ type: 'load', page: 'devices' });
    assert.equal(calls.length, 2);
    await webview.receive({ type: 'action', action: 'syncNow' });
    assert.deepEqual(calls[2], ['syncNow']);

    fake.dialogs.warnings.push(undefined);
    await webview.receive({ type: 'action', action: 'disableSync' });
    assert.equal(calls.length, 3, 'disabling sync needs confirmation');
    assert.equal(webview.messages.at(-1).message, 'Cancelled');

    panel.dispose();
    panel.open();
    assert.equal(fake.panels.length, 2);
    panel.dispose();
});
