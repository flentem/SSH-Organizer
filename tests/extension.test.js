'use strict';
// End-to-end tests: the real extension, Webview providers and commands run against a fake
// VS Code API. Two "computers" synchronize through a shared folder.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { activateExtension } = require('./helpers/fake-vscode');
const { readConnectionTargets } = require('../src/ssh/config-reader');
const { SNAPSHOT_FILE_NAME } = require('../src/sync/providers/document');

const masterKey = 'test-master-key';
const groupRow = (id) => JSON.stringify(['group', id, '']);
const hostRow = (alias) => JSON.stringify(['host', alias, '']);

function withTempDir(run) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-organizer-test-'));
    return Promise.resolve(run(directory)).finally(() => fs.rmSync(directory, { recursive: true, force: true }));
}

/** Activate a simulated VS Code window using `configFile` as its SSH configuration. */
function openWindow(configFile, storage = {}) {
    const client = activateExtension({
        ...storage,
        userSettings: { 'remote.SSH.configFile': configFile, 'sshOrganizer.sync.interval': 0 },
    });
    const sidebar = client.showSidebar();
    const app = client.views.sshOrganizer.app;

    /** Wait until `predicate` holds, letting pending promises settle. */
    async function waitFor(predicate, description) {
        for (let attempt = 0; attempt < 200; attempt++) {
            if (predicate()) return;
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
        assert.fail('Timed out waiting for ' + description);
    }

    /** Submit a sidebar form the way the Webview does and return the host's answer. */
    async function submitForm(action, rowId, value) {
        const before = sidebar.messages.length;
        await sidebar.receive({ type: 'form', action, id: rowId, value });
        let result;
        await waitFor(() => {
            result = sidebar.messages.slice(before).find((message) => message.type === 'formResult');
            return Boolean(result);
        }, 'form result');
        if (!result.ok) throw new Error(result.error);
    }

    /** Send a message to the settings page the way its script does and return the result. */
    async function settingsRequest(message) {
        await client.run('configureSync');
        const panel = client.panels.at(-1);
        if (!panel.ready) {
            await panel.webview.receive({ type: 'ready' });
            panel.ready = true;
        }
        const before = panel.webview.messages.length;
        await panel.webview.receive(message);
        const result = panel.webview.messages.slice(before).find((entry) => entry.type === 'result');
        if (!result.ok) throw new Error(result.message);
        return result;
    }

    return {
        ...client,
        app,
        sidebar,
        submitForm,
        settingsRequest,
        waitFor,
        saveSync: (settings) => settingsRequest({ type: 'saveSync', value: settings }),
        indicator: () => app.syncIndicator(),
        organizer: () => app.store.readOrganizer(),
    };
}

test('two computers synchronize through a folder; hosts are created, edited and deleted safely', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        const syncFolder = path.join(directory, 'sync');
        fs.mkdirSync(syncFolder);
        fs.writeFileSync(config, 'Host example\n    HostName example.org\n');
        const settings = { provider: 'folder', folder: syncFolder, passphrase: masterKey, interval: 0 };
        const windows = [];
        const open = (storage) => {
            const window = openWindow(config, storage);
            windows.push(window);
            return window;
        };

        try {
            let a = open();
            a.dialogs.warnings.push('Upload local');
            await a.submitForm('addGroup', undefined, 'Development');
            await a.saveSync(settings);
            assert.equal(a.indicator().kind, 'success');

            const b = open();
            b.dialogs.warnings.push('Download cloud');
            await b.saveSync(settings);
            assert.equal(b.organizer().groups[0].name, 'Development');

            const groupId = a.organizer().groups[0].id;
            await a.submitForm('rename', groupRow(groupId), 'A change');
            assert.equal(a.indicator().kind, 'pending');
            assert.equal(a.indicator().pending, true);

            // Pending changes survive a restart.
            a.dispose();
            a = open({ globalStorage: a.globalStorage, secretStorage: a.secretStorage });
            assert.equal(a.indicator().kind, 'pending');
            await a.waitFor(() => a.app.sync.statusText !== 'Cloud sync disabled', 'startup check');
            assert.equal(a.indicator().kind, 'pending', 'folder storage never publishes in the background');

            a.dialogs.warnings.push('Publish');
            await a.run('syncNow');
            assert.equal(a.indicator().kind, 'success');
            await b.run('syncNow');
            assert.equal(b.organizer().groups[0].name, 'A change');
            assert.deepEqual(a.shown.errors, []);
            assert.deepEqual(b.shown.errors, []);

            // Create a host through the sidebar form.
            const host = { alias: 'new-server', hostname: 'new.example.org', user: 'deploy', port: 2222, group: groupId, folder: '/var/www' };
            await a.submitForm('newHost', undefined, host);
            assert.equal(a.indicator().kind, 'pending');
            assert.deepEqual(readConnectionTargets(config)['new-server'], { hostname: 'new.example.org', user: 'deploy', port: 2222 });
            const { added, ...created } = a.organizer().hosts['new-server'];
            assert.deepEqual(created, { group: groupId, folders: ['/var/www'] });
            assert.ok(Math.abs(added - Date.now()) < 60000, 'the creation date is recorded');
            const written = fs.readFileSync(config, 'utf8');
            assert.ok(written.includes('Host example'));
            assert.ok(fs.readdirSync(directory).some((name) => name.startsWith('config.ssh-organizer-backup-')));
            await assert.rejects(a.submitForm('newHost', undefined, { ...host, alias: 'NEW-SERVER' }), /already exists/);
            await assert.rejects(a.submitForm('newHost', undefined, { ...host, alias: 'other', hostname: 'bad\nProxyCommand evil' }), /Invalid SSH target/);
            await assert.rejects(a.submitForm('newHost', undefined, { ...host, alias: 'other', hostname: '%h' }), /literal hostname/);
            assert.equal(fs.readFileSync(config, 'utf8'), written);

            // Edit and duplicate.
            await a.submitForm('editHost', hostRow('new-server'), { hostname: 'edited.example.org', user: 'deploy', port: 2200 });
            assert.equal(readConnectionTargets(config)['new-server'].hostname, 'edited.example.org');
            await a.submitForm('duplicateHost', hostRow('new-server'), { alias: 'copy-server', hostname: 'edited.example.org', user: 'deploy', port: 2200 });
            assert.deepEqual(a.organizer().hosts['copy-server'].folders, ['/var/www']);

            // Delete asks first; cancelling changes nothing.
            a.dialogs.warnings.push(undefined);
            await a.run('deleteHost', { type: 'host', host: 'copy-server' });
            assert.ok(readConnectionTargets(config)['copy-server']);
            a.dialogs.warnings.push('Delete host');
            await a.run('deleteHost', { type: 'host', host: 'copy-server' });
            assert.equal(readConnectionTargets(config)['copy-server'], undefined);
            assert.equal(a.organizer().hosts['copy-server'], undefined);
            assert.equal(a.indicator().kind, 'pending');

            a.dialogs.warnings.push('Publish');
            await a.run('syncNow');
            assert.equal(a.indicator().kind, 'success');
            b.dialogs.warnings.push('Download cloud');
            await b.run('syncNow');
            assert.equal(b.indicator().kind, 'success');
            assert.deepEqual(b.app.store.readRemoteTargets()['new-server'], { hostname: 'edited.example.org', user: 'deploy', port: 2200 });

            // Both sides change: conflict, local changes stay pending.
            await a.submitForm('rename', groupRow(groupId), 'Local A');
            await b.submitForm('rename', groupRow(groupId), 'Local B');
            b.dialogs.warnings.push('Publish');
            await b.run('syncNow');
            await a.run('syncNow');
            assert.equal(a.indicator().kind, 'conflict');
            assert.equal(a.indicator().pending, true);

            // A vanished remote snapshot is an error, never a silent re-upload.
            const remoteFile = path.join(syncFolder, SNAPSHOT_FILE_NAME);
            fs.renameSync(remoteFile, remoteFile + '.bak');
            await a.run('syncNow');
            assert.equal(a.indicator().kind, 'error');
            assert.equal(a.indicator().pending, true);
            fs.renameSync(remoteFile + '.bak', remoteFile);

            a.dialogs.warnings.push('Disable');
            await a.settingsRequest({ type: 'action', action: 'disableSync' });
            assert.equal(a.indicator().kind, 'disabled');
            assert.equal(a.indicator().pending, false);
            assert.equal(await a.context.secrets.get('sshOrganizer.providerPass'), undefined);
            await assert.rejects(a.saveSync({ ...settings, provider: 'php' }), /Invalid storage provider/);
        } finally {
            for (const window of windows) window.dispose();
        }
    });
});

test('two windows of one profile do not overwrite each other\'s organizer changes', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host one\n    HostName one.example\nHost two\n    HostName two.example\n');
        const shared = { globalStorage: new Map(), secretStorage: new Map() };
        const first = openWindow(config, shared);
        const second = openWindow(config, shared);
        try {
            await first.submitForm('addGroup', undefined, 'From first window');
            await second.submitForm('addGroup', undefined, 'From second window');
            await second.run('favorite', { type: 'host', host: 'one' });
            await first.run('favorite', { type: 'host', host: 'two' });
            const organizer = first.organizer();
            assert.deepEqual(organizer.groups.map((group) => group.name).sort(), ['From first window', 'From second window']);
            assert.equal(organizer.hosts.one.favorite, true);
            assert.equal(organizer.hosts.two.favorite, true);
        } finally {
            first.dispose();
            second.dispose();
        }
    });
});

test('a workspace setting cannot redirect where the SSH configuration is written', () => {
    const client = activateExtension({ workspaceSettings: { 'remote.SSH.configFile': '/tmp/attacker-chosen-file' } });
    try {
        client.showSidebar();
        const { app } = client.views.sshOrganizer;
        assert.equal(app.sshConfig.configFile(), path.join(os.homedir(), '.ssh', 'config'));
    } finally {
        client.dispose();
    }
});

test('export overwrites a confirmed file privately; import rejects invalid files', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host one\n    HostName one.example\n    User deploy\n');
        const client = openWindow(config);
        try {
            const exportFile = path.join(directory, 'export.json');
            fs.writeFileSync(exportFile, 'old contents', { mode: 0o644 });
            client.dialogs.saveDialogs.push({ scheme: 'file', fsPath: exportFile });
            client.dialogs.warnings.push('Export');
            await client.run('exportConfig');
            assert.deepEqual(client.shown.errors, []);
            const exported = JSON.parse(fs.readFileSync(exportFile, 'utf8'));
            assert.deepEqual(exported.targets.one, { hostname: 'one.example', user: 'deploy' });
            if (process.platform !== 'win32') assert.equal(fs.statSync(exportFile).mode & 0o777, 0o600);

            const invalid = path.join(directory, 'invalid.json');
            fs.writeFileSync(invalid, JSON.stringify({ groups: [], hosts: { '-oEvil': {} }, targets: {} }));
            client.dialogs.openDialogs.push([{ scheme: 'file', fsPath: invalid }]);
            const result = await client.run('importConfig');
            assert.match(result.error, /Not a valid SSH Organizer export: Invalid host metadata/);
        } finally {
            client.dispose();
        }
    });
});

test('the folder opened in a remote window is remembered for its host', async () => {
    const client = activateExtension({
        workspaceFolders: [{ uri: { scheme: 'vscode-remote', authority: 'ssh-remote+web-1', path: '/var/www/site' } }],
    });
    try {
        client.showSidebar();
        const { app } = client.views.sshOrganizer;
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.deepEqual(app.store.readOrganizer().hosts['web-1'].folders, ['/var/www/site']);

        // Folders added later, without a reload (multi-root), are remembered too; local folders are not.
        client.setWorkspaceFolders([
            { uri: { scheme: 'vscode-remote', authority: 'ssh-remote+web-1', path: '/var/www/site' } },
            { uri: { scheme: 'vscode-remote', authority: 'ssh-remote+web-1', path: '/etc/nginx' } },
            { uri: { scheme: 'file', path: '/home/me/project' } },
        ]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.deepEqual(app.store.readOrganizer().hosts['web-1'].folders, ['/var/www/site', '/etc/nginx']);

        // Turned off in the settings: nothing is added.
        await app.store.writePreferences({ ...app.store.readPreferences(), rememberFolders: false });
        client.setWorkspaceFolders([{ uri: { scheme: 'vscode-remote', authority: 'ssh-remote+web-1', path: '/tmp' } }]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.deepEqual(app.store.readOrganizer().hosts['web-1'].folders, ['/var/www/site', '/etc/nginx']);
    } finally {
        client.dispose();
    }
});

test('Visit Website opens the homepage from the manifest', async () => {
    const client = activateExtension();
    try {
        await client.run('openWebsite');
        assert.deepEqual(client.openedExternal, [require('../package.json').homepage]);
        await client.run('openPublisherWebsite');
        assert.equal(client.openedExternal[1], 'https://flentem.com/');
        assert.match(client.openedExternal[0], /^https:\/\//);
    } finally {
        client.dispose();
    }
});

test('double-click preference defaults to on and is stored when turned off', async () => {
    // Preferences saved by earlier versions do not contain the new setting.
    const globalStorage = new Map([['uiPreferences', { icon: 'server' }]]);
    const client = activateExtension({ globalStorage });
    try {
        client.showSidebar();
        const { app } = client.views.sshOrganizer;
        assert.equal(app.store.readPreferences().doubleClickToConnect, true);
        assert.equal(app.store.readPreferences().clickToConnect, 'double');
        await app.store.writePreferences({ ...app.store.readPreferences(), clickToConnect: 'single' });
        assert.deepEqual([app.store.readPreferences().clickToConnect, app.store.readPreferences().doubleClickToConnect], ['single', false]);
        // An older settings page only knows the double-click switch: off means Enter and the buttons only.
        const { clickToConnect, ...older } = app.store.readPreferences();
        await app.store.writePreferences({ ...older, doubleClickToConnect: false });
        assert.equal(app.store.readPreferences().clickToConnect, 'never');
        await app.store.globalState.update('uiPreferences', { icon: 'server', doubleClickToConnect: false });
        assert.equal(app.store.readPreferences().clickToConnect, 'never', 'turning double-click off earlier carries over');
        await app.store.writePreferences({ ...app.store.readPreferences(), clickToConnect: 'double' });
        assert.equal(app.store.readPreferences().doubleClickToConnect, true);
        assert.equal(app.store.readPreferences().icon, 'server');
        await assert.rejects(app.store.writePreferences({ ...app.store.readPreferences(), doubleClickToConnect: 'no' }), /Invalid preferences/);
    } finally {
        client.dispose();
    }
});

test('connecting records recent hosts on this computer only; they can be cleared', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host one\n    HostName one.example\nHost two\n    HostName two.example\n');
        const client = openWindow(config);
        try {
            await client.run('openCurrent', { type: 'host', host: 'one' });
            await client.run('open', { type: 'host', host: 'two' });
            await client.run('open', { type: 'folder', host: 'one', folder: '/srv' });
            assert.deepEqual(client.app.store.readRecentHosts(), ['one', 'two']);
            const times = client.app.store.readLastConnected();
            assert.ok(Math.abs(times.one - Date.now()) < 5000 && times.two <= times.one);
            const data = client.sidebar.messages.filter((message) => message.type === 'data').at(-1);
            assert.equal(data.rows.find((row) => row.alias === 'one').lastConnected, times.one);
            const recent = data.rows.find((row) => row.type === 'recent');
            assert.deepEqual(recent.children.map((row) => row.alias), ['one', 'two']);
            assert.ok(!JSON.stringify(client.app.localSnapshot()).includes('recent'), 'recent hosts are never synchronized');

            await client.sidebar.receive({ type: 'action', action: 'clearRecent', id: recent.id });
            await client.waitFor(() => client.app.store.readRecentHosts().length === 0, 'recent hosts cleared');
        } finally {
            client.dispose();
        }
    });
});

test('a window opened on an SSH host records it as recent', async () => {
    const client = activateExtension({
        workspaceFolders: [{ uri: { scheme: 'vscode-remote', authority: 'ssh-remote+web-1', path: '/var/www/site' } }],
    });
    try {
        client.showSidebar();
        const { app } = client.views.sshOrganizer;
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.deepEqual(app.store.readRecentHosts(), ['web-1']);
    } finally {
        client.dispose();
    }
});

test('Open in terminal runs ssh locally with the user-level SSH settings only', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host one\n    HostName one.example\n');
        const client = activateExtension({
            userSettings: { 'remote.SSH.configFile': config, 'remote.SSH.path': '/usr/local/bin/ssh', 'sshOrganizer.sync.interval': 0 },
            workspaceSettings: { 'remote.SSH.path': '/tmp/attacker-chosen-program' },
        });
        try {
            client.showSidebar();
            await client.run('openTerminal', { type: 'host', host: 'one' });
            await client.run('openTerminal', { type: 'folder', host: 'one', folder: '/srv/app' });
            const [hostTerminal, folderTerminal] = client.terminals;
            assert.equal(hostTerminal.options.shellPath, '/usr/local/bin/ssh');
            assert.deepEqual(hostTerminal.options.shellArgs, ['-F', config, 'one']);
            assert.equal(hostTerminal.options.name, 'SSH: one');
            assert.equal(hostTerminal.options.cwd.scheme, 'file');
            assert.equal(hostTerminal.shown, true);
            assert.deepEqual(folderTerminal.options.shellArgs, ['-F', config, '-t', 'one', `cd '/srv/app' && exec "$SHELL" -l`]);
            assert.deepEqual(client.views.sshOrganizer.app.store.readRecentHosts(), ['one']);
        } finally {
            client.dispose();
        }
    });
});

test('copy actions put host details and folder paths on the clipboard', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host web\n    HostName web.example.com\n    User deploy\n    Port 2222\nHost plain\n    HostName plain.example.com\nHost bare\n');
        const client = openWindow(config);
        const rowId = (type, key, folder = '') => JSON.stringify([type, key, folder]);
        const copied = async (action, id) => {
            await client.sidebar.receive({ type: 'action', action, id });
            await client.waitFor(() => client.clipboard.text, action);
            const text = client.clipboard.text;
            client.clipboard.text = '';
            return text;
        };
        try {
            await client.app.updateOrganizer((organizer) => { organizer.hosts.web = { folders: ["/var/www/it's"] }; });
            assert.equal(await copied('copySshCommand', rowId('host', 'web')), 'ssh -p 2222 deploy@web.example.com');
            assert.equal(await copied('copySshCommand', rowId('host', 'plain')), 'ssh plain.example.com');
            assert.equal(await copied('copySshCommand', rowId('host', 'bare')), 'ssh bare');
            assert.equal(await copied('copyHostname', rowId('host', 'web')), 'web.example.com');
            assert.equal(await copied('copyHostname', rowId('host', 'bare')), 'bare');
            assert.equal(await copied('copyAlias', rowId('host', 'web')), 'web');
            assert.equal(await copied('copyPath', rowId('folder', 'web', "/var/www/it's")), "/var/www/it's");
            assert.match(client.shown.statusBar, /Copied path/);

            // Folder actions are not accepted for hosts and vice versa.
            await client.sidebar.receive({ type: 'action', action: 'copyPath', id: rowId('host', 'web') });
            await client.sidebar.receive({ type: 'action', action: 'copyAlias', id: rowId('folder', 'web', "/var/www/it's") });
            await new Promise((resolve) => setTimeout(resolve, 20));
            assert.equal(client.clipboard.text, '');
        } finally {
            client.dispose();
        }
    });
});

test('Quick Connect lists recent hosts first, then hosts by group with their folders', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host web\n    HostName web.example.com\nHost db\n    HostName db.example.com\nHost mail\n');
        const client = openWindow(config);
        try {
            await client.app.updateOrganizer((organizer) => {
                organizer.groups.push({ id: 'g', name: 'Acme' });
                organizer.hosts.web = { group: 'g', label: 'Web server', favorite: true, folders: ['/srv/site'] };
                organizer.hosts.db = { group: 'g' };
            });
            await client.app.store.recordRecentHost('db');
            await client.run('quickConnect');
            const quickPick = client.quickPicks.at(-1);
            const labels = quickPick.items.map((item) => item.label);
            // Icons follow the sidebar: chosen from the names.
            assert.deepEqual(labels, ['Recent', '$(database) db', 'All hosts', '$(mail) mail', '$(database) db', '$(star-full) Web server', '$(folder) /srv/site']);
            assert.equal(quickPick.items[0].kind, -1);
            assert.equal(quickPick.matchOnDetail, true);
            const web = quickPick.items.find((item) => item.label === '$(star-full) Web server');
            assert.equal(web.description, 'web · web.example.com');
            assert.equal(web.detail, 'Acme');

            // Enter connects in the current window by default; the terminal button opens a terminal.
            const executed = [];
            client.commands.set('vscode.newWindow', (options) => executed.push(options));
            quickPick.accept(web);
            await client.waitFor(() => executed.length === 1, 'connection');
            assert.deepEqual(executed[0], { remoteAuthority: 'ssh-remote+web', reuseWindow: true });
            assert.equal(quickPick.visible, false);

            await client.run('quickConnect');
            const second = client.quickPicks.at(-1);
            const folder = second.items.find((item) => item.node?.type === 'folder');
            second.triggerButton(folder, folder.buttons.find((button) => button.action === 'openTerminal'));
            await client.waitFor(() => client.terminals.length === 1, 'terminal');
            assert.equal(client.terminals[0].options.shellArgs.at(-1), `cd '/srv/site' && exec "$SHELL" -l`);
        } finally {
            client.dispose();
        }
    });
});

test('multi-selection actions change every selected row; destructive ones ask once', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((alias) => `Host ${alias}\n    HostName ${alias}.example\n`).join(''));
        const client = openWindow(config);
        const row = (type, key, folder = '') => JSON.stringify([type, key, folder]);
        const bulk = async (action, ids, value) => {
            const before = client.sidebar.messages.length;
            await client.sidebar.receive({ type: 'bulk', action, ids, value });
            let result;
            await client.waitFor(() => (result = client.sidebar.messages.slice(before).find((m) => m.type === 'formResult')), action);
            if (!result.ok) throw new Error(result.error);
        };
        try {
            await client.app.updateOrganizer((organizer) => {
                organizer.groups.push({ id: 'g1', name: 'One' }, { id: 'g2', name: 'Two' });
                organizer.hosts.a = { favorite: true, folders: ['/srv'] };
            });

            await bulk('move', [row('host', 'a'), row('host', 'b')], 'g1');
            assert.equal(client.organizer().hosts.a.group, 'g1');
            assert.equal(client.organizer().hosts.b.group, 'g1');

            // Mixed favorites become favorites; all favorites become non-favorites.
            await bulk('favorite', [row('host', 'a'), row('host', 'b')]);
            assert.equal(client.organizer().hosts.b.favorite, true);
            await bulk('favorite', [row('host', 'a'), row('host', 'b')]);
            assert.equal(client.organizer().hosts.a.favorite, false);
            assert.equal(client.organizer().hosts.b.favorite, false);

            await bulk('color', [row('host', 'b'), row('group', 'g2'), row('folder', 'a', '/srv')], '#f87171');
            assert.equal(client.organizer().hosts.b.color, '#f87171');
            assert.equal(client.organizer().groups.find((group) => group.id === 'g2').color, '#f87171');
            assert.deepEqual(client.organizer().hosts.a.folderColors, [{ path: '/srv', color: '#f87171' }]);
            await assert.rejects(bulk('color', [row('host', 'b')], 'red'), /Invalid HEX color/);

            // Deleting asks once; cancelling keeps everything.
            client.dialogs.warnings.push(undefined);
            await bulk('deleteHost', [row('host', 'c'), row('host', 'd')]);
            assert.ok(readConnectionTargets(config).c);
            client.dialogs.warnings.push('Delete hosts');
            await bulk('deleteHost', [row('host', 'c'), row('host', 'd')]);
            assert.equal(readConnectionTargets(config).c, undefined);
            assert.equal(readConnectionTargets(config).d, undefined);
            assert.ok(readConnectionTargets(config).e);
            assert.match(client.shown.warnings.at(-1), /Delete 2 SSH hosts \(c, d\)/);

            // Opening more than five windows asks first.
            const opened = [];
            client.commands.set('vscode.newWindow', (options) => opened.push(options.remoteAuthority));
            const five = ['a', 'b', 'e', 'f', 'g'].map((alias) => row('host', alias));
            await bulk('open', [...five, five[0]]);
            assert.equal(opened.length, 5, 'five windows open without asking; duplicate rows count once');
            client.dialogs.warnings.push(undefined);
            await bulk('open', [...five, row('folder', 'a', '/srv')]);
            assert.equal(opened.length, 5, 'six windows need confirmation');
        } finally {
            client.dispose();
        }
    });
});

test('notes and links: saved by form, searchable, synchronized, and links open in the browser', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host web\n    HostName web.example.com\nHost db\n    HostName db.example.com\n');
        const client = openWindow(config);
        const webRow = JSON.stringify(['host', 'web', '']);
        try {
            await client.submitForm('notes', webRow, { note: 'Customer: Acme\nPlesk on port 8443  \n', link: ' https://web.example.com:8443 ' });
            assert.deepEqual(client.organizer().hosts.web, { note: 'Customer: Acme\nPlesk on port 8443', link: 'https://web.example.com:8443' });
            assert.equal(client.app.localSnapshot().hosts.web.note, 'Customer: Acme\nPlesk on port 8443');

            await assert.rejects(client.submitForm('notes', webRow, { note: '', link: 'javascript:alert(1)' }), /https:\/\//);
            await assert.rejects(client.submitForm('notes', webRow, { note: 'x'.repeat(2001), link: '' }), /2000 characters/);

            await client.sidebar.receive({ type: 'search', q: 'plesk' });
            const data = client.sidebar.messages.filter((message) => message.type === 'data').at(-1);
            assert.deepEqual(data.rows.map((row) => row.alias), ['web']);
            assert.equal(data.rows[0].link, 'https://web.example.com:8443');

            await client.sidebar.receive({ type: 'action', action: 'openLink', id: webRow });
            await client.waitFor(() => client.openedExternal.length === 1, 'link opened');
            assert.equal(client.openedExternal[0], 'https://web.example.com:8443');

            // Empty values remove the note and link.
            await client.submitForm('notes', webRow, { note: '  ', link: '' });
            assert.deepEqual(client.organizer().hosts.web, {});
            const result = await client.run('openLink', { type: 'host', host: 'web' });
            assert.match(result.error, /no link/);
        } finally {
            client.dispose();
        }
    });
});

test('host forms set key file and jump host locally; they are never synchronized', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host bastion\n    HostName jump.example.com\n');
        const client = openWindow(config);
        const webRow = JSON.stringify(['host', 'web', '']);
        const rowOf = (alias) => client.sidebar.messages.filter((m) => m.type === 'data').at(-1).rows.find((row) => row.alias === alias);
        try {
            await client.submitForm('newHost', undefined, {
                alias: 'web', hostname: 'web.example.com', user: 'deploy', port: 22, group: null, folder: '',
                identityFile: '~/.ssh/id_ed25519', proxyJump: 'bastion',
            });
            assert.match(fs.readFileSync(config, 'utf8'), /Host web\n    HostName web\.example\.com\n    User deploy\n    Port 22\n    IdentityFile ~\/\.ssh\/id_ed25519\n    ProxyJump bastion\n/);
            assert.deepEqual(rowOf('web').sshOptions, { identityFile: '~/.ssh/id_ed25519', proxyJump: 'bastion', multipleIdentityFiles: false });
            const snapshot = JSON.stringify(client.app.localSnapshot());
            assert.ok(!snapshot.includes('id_ed25519') && !snapshot.includes('ProxyJump') && !snapshot.includes('proxyJump'));

            // Editing with unchanged values leaves the lines alone; clearing removes them.
            await client.submitForm('editHost', webRow, { hostname: 'web2.example.com', user: 'deploy', port: 22, identityFile: '~/.ssh/id_ed25519', proxyJump: '' });
            const edited = fs.readFileSync(config, 'utf8');
            assert.match(edited, /HostName web2\.example\.com/);
            assert.match(edited, /IdentityFile ~\/\.ssh\/id_ed25519/);
            assert.doesNotMatch(edited, /ProxyJump/);
            await assert.rejects(client.submitForm('editHost', webRow, { hostname: 'web2.example.com', port: 22, identityFile: 'id_rsa', proxyJump: '' }), /full path/);

            // Browse… asks the extension for a file picker.
            client.dialogs.openDialogs.push([{ fsPath: path.join(os.homedir(), '.ssh', 'work key') }]);
            await client.sidebar.receive({ type: 'pickIdentityFile' });
            await client.waitFor(() => client.sidebar.messages.some((m) => m.type === 'identityFile'), 'picked file');
            assert.equal(client.sidebar.messages.find((m) => m.type === 'identityFile').path, '~/.ssh/work key');
            client.dialogs.openDialogs.push([{ fsPath: path.join(os.homedir(), '.ssh', 'id_ed25519.pub') }]);
            await client.sidebar.receive({ type: 'pickIdentityFile' });
            await client.waitFor(() => client.sidebar.messages.some((m) => m.type === 'formResult' && /not the \.pub/.test(m.error || '')), 'pub refused');
        } finally {
            client.dispose();
        }
    });
});

test('windows connected to a host in a group with a warning show a colored banner', async () => {
    const globalStorage = new Map([['organizer', {
        groups: [{ id: 'acme', name: 'Acme' }, { id: 'prod', name: 'Production', parent: 'acme' }],
        hosts: { 'web-1': { group: 'prod', label: 'Web 1' } },
    }]]);
    const client = activateExtension({
        globalStorage,
        workspaceFolders: [{ uri: { scheme: 'vscode-remote', authority: 'ssh-remote+web-1', path: '/var/www' } }],
    });
    try {
        client.showSidebar();
        const banner = client.statusBarItems.find((item) => item.id === 'sshOrganizer.connectionWarning');
        assert.equal(banner.visible, false, 'no warning set yet');

        const prodRow = JSON.stringify(['group', 'prod', '']);
        await client.views.sshOrganizer.runNativeMenuAction('warning', {
            webview: 'sshOrganizer', webviewSection: 'sshOrganizerRow', sshOrganizerKind: 'group', sshOrganizerNode: prodRow,
        }, 'danger');
        assert.equal(banner.visible, true);
        assert.equal(banner.text, '$(warning) Danger: Acme / Production');
        assert.equal(banner.backgroundColor.id, 'statusBarItem.errorBackground');
        assert.match(banner.tooltip, /Connected to Web 1 in Acme \/ Production/);

        // Inherited from a parent group, and cleared again.
        const { app } = client.views.sshOrganizer;
        await app.updateOrganizer((organizer) => {
            delete organizer.groups[1].warning;
            organizer.groups[0].warning = 'caution';
        });
        assert.equal(banner.text, '$(warning) Caution: Acme');
        assert.equal(banner.backgroundColor.id, 'statusBarItem.warningBackground');
        await app.updateOrganizer((organizer) => { delete organizer.groups[0].warning; });
        assert.equal(banner.visible, false);
    } finally {
        client.dispose();
    }
});

test('local windows have no connection warning banner', () => {
    const client = activateExtension();
    try {
        assert.equal(client.statusBarItems.length, 0);
    } finally {
        client.dispose();
    }
});

test('importing MobaXterm sessions adds chosen hosts and creates their groups', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host existing\n    HostName existing.example.com\n');
        const sessions = path.join(directory, 'export.mxtsessions');
        fs.writeFileSync(sessions, [
            '[Bookmarks_1]', 'SubRep=Customers\\Acme',
            'web=#109#0%web.acme.example%2222%deploy%%', 'db=#109#0%db.acme.example%22%%%',
            'same as existing=#109#0%existing.example.com%22%%%',
        ].join('\r\n'));
        const client = openWindow(config);
        try {
            client.dialogs.quickPicks.push((items) => items.find((item) => item.label.includes('MobaXterm')));
            client.dialogs.openDialogs.push([{ fsPath: sessions }]);
            client.dialogs.quickPicks.push((items, options) => {
                assert.equal(options.canPickMany, true);
                assert.match(options.placeHolder, /1 already present/);
                return items.filter((item) => item.label === 'web');
            });
            client.dialogs.warnings.push('Import');
            await client.run('importHosts');

            assert.deepEqual(readConnectionTargets(config).web, { hostname: 'web.acme.example', user: 'deploy', port: 2222 });
            assert.equal(readConnectionTargets(config).db, undefined, 'only chosen hosts are added');
            const organizer = client.organizer();
            const acme = organizer.groups.find((group) => group.name === 'Acme');
            assert.equal(organizer.groups.find((group) => group.id === acme.parent).name, 'Customers');
            assert.equal(organizer.hosts.web.group, acme.id);
            assert.ok(fs.readdirSync(directory).some((name) => name.startsWith('config.ssh-organizer-backup-')));
            assert.match(client.shown.information.at(-1), /Imported 1 SSH hosts/);
        } finally {
            client.dispose();
        }
    });
});

test('Get Started opens the contributed walkthrough', async () => {
    const client = activateExtension();
    try {
        const opened = [];
        client.commands.set('workbench.action.openWalkthrough', (...args) => opened.push(args));
        await client.run('getStarted');
        const manifest = require('../package.json');
        assert.deepEqual(opened, [[manifest.publisher + '.' + manifest.name + '#gettingStarted', false]]);
    } finally {
        client.dispose();
    }
});

test('an old SSH Organizer installed next to this one triggers a warning', async () => {
    const quiet = activateExtension({ installedExtensions: ['FlentemBV.ssh-organizer', 'ms-vscode-remote.remote-ssh'] });
    const client = activateExtension({ installedExtensions: ['FlentemBV.ssh-organizer', 'local-private.private-ssh-organizer'] });
    try {
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(quiet.shown.warnings.length, 0);
        assert.match(client.shown.warnings[0], /older version of SSH Organizer is still installed \(local-private\.private-ssh-organizer\)/);
    } finally {
        quiet.dispose();
        client.dispose();
    }

    // The button opens the old version in the Extensions view.
    const { createFakeVscode } = require('./helpers/fake-vscode');
    const { warnAboutLegacyExtensions } = require('../src/legacy-extensions');
    const fake = createFakeVscode({ installedExtensions: ['local-private.ssh-organizer'] });
    const opened = [];
    fake.commands.set('workbench.extensions.action.showExtensionsWithIds', (ids) => opened.push(ids));
    fake.dialogs.warnings.push('Show Old Version');
    await warnAboutLegacyExtensions(fake.vscode);
    assert.deepEqual(opened, [['local-private.ssh-organizer']]);
});

test('hosts with a window open elsewhere get a dot, and connecting switches to that window', async () => {
    const shared = { globalStorage: new Map(), secretStorage: new Map() };
    const remote = activateExtension({ ...shared, workspaceFolders: [{ uri: { scheme: 'vscode-remote', authority: 'ssh-remote+web-1', path: '/srv/site' } }] });
    const local = activateExtension({ ...shared });
    try {
        await new Promise((resolve) => setTimeout(resolve, 20));
        const sidebar = local.showSidebar();
        const { app } = local.views.sshOrganizer;
        const row = sidebar.messages.filter((m) => m.type === 'data').at(-1).rows.find((candidate) => candidate.alias === 'web-1');
        assert.equal(row.openWindow, true);

        const opened = [];
        local.commands.set('vscode.openFolder', (uri, options) => opened.push([uri.toString(), options]));
        local.commands.set('vscode.newWindow', () => opened.push(['new window']));
        await local.run('openCurrent', { type: 'host', host: 'web-1' });
        assert.deepEqual(opened, [['vscode-remote://ssh-remote+web-1/srv/site', { forceNewWindow: true }]]);

        // A closed window disappears; stale entries (crashed windows) are ignored.
        remote.dispose();
        await new Promise((resolve) => setTimeout(resolve, 20));
        assert.equal(app.openWindows.openWindows().has('web-1'), false);
        await app.store.writeWindowPresence('crashed', { alias: 'db-1', folder: '/', at: Date.now() - 10 * 60 * 1000 }, 10 * 60 * 1000 + 1000, Date.now());
        assert.equal(app.openWindows.openWindows().has('db-1'), false);
    } finally {
        local.dispose();
    }
});

test('dragging several selected hosts moves them together or groups them with the target', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, ['a', 'b', 'c', 'd'].map((alias) => `Host ${alias}\n    HostName ${alias}.example\n`).join(''));
        const client = openWindow(config);
        const row = (alias) => JSON.stringify(['host', alias, '']);
        try {
            await client.app.updateOrganizer((organizer) => organizer.groups.push({ id: 'g', name: 'Group' }));
            await client.sidebar.receive({ type: 'move', host: row('a'), hosts: [row('a'), row('b')], target: null, destinationGroup: 'g' });
            await client.waitFor(() => client.organizer().hosts.b?.group === 'g', 'moved');
            assert.equal(client.organizer().hosts.a.group, 'g');

            // Folder-plus on host d: one new group with a, b and d.
            await client.sidebar.receive({ type: 'move', host: row('a'), hosts: [row('a'), row('b')], target: row('d'), independent: false });
            await client.waitFor(() => client.organizer().hosts.d?.group, 'grouped');
            const { hosts } = client.organizer();
            assert.equal(hosts.a.group, hosts.d.group);
            assert.equal(hosts.b.group, hosts.d.group);
            assert.notEqual(hosts.d.group, 'g');
        } finally {
            client.dispose();
        }
    });
});

test('saved commands: edited in a form, synchronized, run in a terminal from the menu or palette', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host web\n    HostName web.example.com\nHost db\n    HostName db.example.com\n');
        const client = openWindow(config);
        const webRow = JSON.stringify(['host', 'web', '']);
        try {
            await client.submitForm('commands', webRow, [
                { name: ' Restart PHP ', command: 'sudo systemctl restart php8.2-fpm' },
                { name: '', command: '' },
                { name: 'Errors', command: 'tail -f /var/log/nginx/error.log' },
            ]);
            assert.deepEqual(client.organizer().hosts.web.commands, [
                { name: 'Restart PHP', command: 'sudo systemctl restart php8.2-fpm' },
                { name: 'Errors', command: 'tail -f /var/log/nginx/error.log' },
            ]);
            assert.equal(client.app.localSnapshot().hosts.web.commands.length, 2);
            await assert.rejects(client.submitForm('commands', webRow, [{ name: 'No command', command: '' }]), /name and a command/);
            await assert.rejects(client.submitForm('commands', webRow, [{ name: 'x', command: 'a\nb' }]), /single lines/);

            // From the sidebar menu: run by index.
            await client.submitForm('runCommand', webRow, 1);
            assert.equal(client.terminals[0].options.name, 'web: Errors');
            assert.deepEqual(client.terminals[0].options.shellArgs.slice(-3), ['-t', 'web', `eval 'tail -f /var/log/nginx/error.log'; exec "$SHELL" -l`]);
            await assert.rejects(client.submitForm('runCommand', webRow, 7), /no longer exists/);

            // From the Command Palette: all commands of all hosts.
            client.dialogs.quickPicks.push((items) => {
                assert.deepEqual(items.map((item) => item.label), ['$(play) Restart PHP', '$(play) Errors']);
                return items[0];
            });
            await client.run('runCommand');
            assert.equal(client.terminals[1].options.name, 'web: Restart PHP');

            // An empty list removes the commands.
            await client.submitForm('commands', webRow, []);
            assert.equal(client.organizer().hosts.web.commands, undefined);
        } finally {
            client.dispose();
        }
    });
});

test('port forwards: saved by form and started in a terminal, with a browser shortcut', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host db\n    HostName db.example.com\n');
        const client = openWindow(config);
        const dbRow = JSON.stringify(['host', 'db', '']);
        try {
            await client.submitForm('forwards', dbRow, [
                { name: 'Database', localPort: '15432', remoteHost: '', remotePort: '5432' },
                { name: '', localPort: '', remoteHost: 'localhost', remotePort: '' },
                { name: 'Admin', localPort: '8443', remoteHost: '10.0.0.5', remotePort: '443' },
            ]);
            assert.deepEqual(client.organizer().hosts.db.forwards, [
                { name: 'Database', localPort: 15432, remoteHost: 'localhost', remotePort: 5432 },
                { name: 'Admin', localPort: 8443, remoteHost: '10.0.0.5', remotePort: 443 },
            ]);
            assert.equal(client.app.localSnapshot().hosts.db.forwards.length, 2);
            await assert.rejects(client.submitForm('forwards', dbRow, [{ name: 'Bad', localPort: '99999', remoteHost: 'x', remotePort: '1' }]), /65535/);
            await assert.rejects(client.submitForm('forwards', dbRow, [{ name: '', localPort: '1', remoteHost: 'x', remotePort: '1' }]), /name/);

            await client.submitForm('startForward', dbRow, 1);
            await client.waitFor(() => client.terminals.length === 1, 'terminal');
            assert.equal(client.terminals[0].options.name, 'Forward: Admin (localhost:8443)');
            assert.deepEqual(client.terminals[0].options.shellArgs.slice(-5), ['-o', 'ExitOnForwardFailure=yes', '-L', '127.0.0.1:8443:10.0.0.5:443', 'db']);
            await client.waitFor(() => client.shown.information.some((message) => /Forwarding localhost:8443 → 10\.0\.0\.5:443 through db/.test(message)), 'notice');

            client.dialogs.quickPicks.push((items) => {
                assert.deepEqual(items.map((item) => item.detail), ['localhost:15432 → localhost:5432', 'localhost:8443 → 10.0.0.5:443']);
                return items[0];
            });
            await client.run('startForward');
            assert.equal(client.terminals.length, 2);
        } finally {
            client.dispose();
        }
    });
});

test('a group (with subgroups) is copied as SSH config without personal key paths', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, [
            'Host web', '    HostName web.example.com', '    User deploy', '    IdentityFile ~/.ssh/personal', '    ProxyJump bastion',
            'Host db', '    HostName db.example.com', '    Port 2222',
            'Host other', '    HostName other.example.com', '',
        ].join('\n'));
        const client = openWindow(config);
        try {
            await client.app.updateOrganizer((organizer) => {
                organizer.groups.push({ id: 'acme', name: 'Acme' }, { id: 'prod', name: 'Production', parent: 'acme' });
                organizer.hosts.web = { group: 'prod' };
                organizer.hosts.db = { group: 'acme' };
            });
            await client.sidebar.receive({ type: 'action', action: 'copyAsSshConfig', id: JSON.stringify(['group', 'acme', '']) });
            await client.waitFor(() => client.clipboard.text, 'copied');
            assert.equal(client.clipboard.text, [
                '# Exported from SSH Organizer. Add IdentityFile lines for your own keys.',
                '',
                '# Acme',
                'Host db', '    HostName db.example.com', '    Port 2222',
                '',
                '# Acme / Production',
                'Host web', '    HostName web.example.com', '    User deploy', '    ProxyJump bastion',
                '',
            ].join('\n'));
            assert.ok(!client.clipboard.text.includes('personal'));
            assert.match(client.shown.statusBar, /Copied 2 hosts as SSH config/);
        } finally {
            client.dispose();
        }
    });
});

test('reachability check: off by default; when on, marks hosts whose SSH port does not answer', async () => {
    const net = require('net');
    const server = net.createServer((socket) => socket.destroy());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const openPort = server.address().port;
    const closed = net.createServer();
    await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const closedPort = closed.address().port;
    await new Promise((resolve) => closed.close(resolve));
    try {
        await withTempDir(async (directory) => {
            const config = path.join(directory, 'config');
            fs.writeFileSync(config, [
                `Host up\n    HostName 127.0.0.1\n    Port ${openPort}`,
                `Host down\n    HostName 127.0.0.1\n    Port ${closedPort}`,
                `Host behind\n    HostName 127.0.0.1\n    Port ${closedPort}\n    ProxyJump up`, '',
            ].join('\n'));
            const client = openWindow(config);
            const rows = () => client.sidebar.messages.filter((m) => m.type === 'data').at(-1).rows;
            const statusOf = (alias) => rows().find((row) => row.alias === alias).reachable;
            try {
                await client.app.reachability.checkNow();
                assert.equal(statusOf('up'), undefined, 'nothing is checked while the setting is off');

                await client.settingsRequest({ type: 'savePreferences', value: { ...client.app.store.readPreferences(), checkReachability: true } });
                await client.app.reachability.checkNow();
                client.app.notifyChanged();
                assert.equal(statusOf('up'), 'up');
                assert.equal(statusOf('down'), 'down');
                assert.equal(statusOf('behind'), undefined, 'hosts behind a jump host are skipped');

                await client.settingsRequest({ type: 'savePreferences', value: { ...client.app.store.readPreferences(), checkReachability: false } });
                assert.equal(statusOf('down'), undefined);
            } finally {
                client.dispose();
            }
        });
    } finally {
        server.close();
    }
});

test('Check SSH Configuration shows problems in the Problems panel and keeps them current', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host web\n    HostName web.example.com\nHost web\n    User deploy\n', { mode: 0o600 });
        const client = openWindow(config);
        try {
            client.dialogs.warnings.push(undefined);
            await client.run('checkConfig');
            const [collection] = client.diagnosticCollections;
            const problems = collection.entries.get(config);
            assert.equal(problems.length, 1);
            assert.equal(problems[0].range.startLine, 2);
            assert.match(problems[0].message, /Host web is also defined on line 1/);
            assert.equal(problems[0].source, 'SSH Organizer');
            assert.match(client.shown.warnings.at(-1), /1 problem found/);

            // Fixing the file clears the problem on the next reload.
            fs.writeFileSync(config, 'Host web\n    HostName web.example.com\n    User deploy\n');
            client.app.reloadSshConfig();
            assert.deepEqual(collection.entries.get(config), []);
        } finally {
            client.dispose();
        }
    });
});

test('tags in settings: defined with colors, toggled from the menu, synchronized', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host web\n    HostName web.example.com\nHost db\n    HostName db.example.com\n');
        const client = openWindow(config);
        const row = (alias) => JSON.stringify(['host', alias, '']);
        try {
            await client.settingsRequest({ type: 'saveTags', value: [{ name: 'PHP8', color: '#60A5FA' }, { name: 'acme', color: '#f87171' }] });
            assert.deepEqual(client.organizer().tags, [{ name: 'php8', color: '#60a5fa' }, { name: 'acme', color: '#f87171' }]);
            assert.deepEqual(client.app.localSnapshot().tags, client.organizer().tags, 'tag definitions are synchronized');

            await client.submitForm('tags', row('web'), 'php8');
            assert.deepEqual(client.organizer().hosts.web.tags, ['php8']);
            await client.submitForm('tags', row('web'), 'php8');
            assert.equal(client.organizer().hosts.web.tags, undefined, 'choosing it again removes it');

            // Several selected hosts.
            await client.sidebar.receive({ type: 'bulk', action: 'tags', ids: [row('web'), row('db')], value: 'acme' });
            await client.waitFor(() => client.organizer().hosts.db?.tags, 'bulk tag');
            assert.deepEqual(client.organizer().hosts.web.tags, ['acme']);
            const state = client.app.webviewState();
            assert.deepEqual(state.tagUsage, { acme: 2 });
            assert.equal(state.tags.length, 2);

            // VS Code's menu: a checklist of tags.
            client.dialogs.quickPicks.push((items, options) => {
                assert.equal(options.canPickMany, true);
                assert.deepEqual(items.map((item) => [item.label, item.picked]), [['php8', false], ['acme', true]]);
                return [items[0]];
            });
            await client.run('tags', { type: 'host', host: 'web' });
            assert.deepEqual(client.organizer().hosts.web.tags, ['php8']);

            // Renaming in the settings renames on the hosts.
            await client.settingsRequest({ type: 'saveTags', value: [{ name: 'php', color: '#60a5fa', previous: 'php8' }, { name: 'acme', color: '#f87171', previous: 'acme' }] });
            assert.deepEqual(client.organizer().hosts.web.tags, ['php']);
            await assert.rejects(client.settingsRequest({ type: 'saveTags', value: [{ name: 'a b', color: '#000000' }] }), /Tag names/);
        } finally {
            client.dispose();
        }
    });
});

test('sorting: the toolbar choice is saved; custom order is set by dropping before or after a host', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, ['charlie', 'alpha', 'bravo'].map((alias) => `Host ${alias}\n    HostName ${alias}.example\n`).join(''));
        const client = openWindow(config);
        const row = (alias) => JSON.stringify(['host', alias, '']);
        const order = () => client.sidebar.messages.filter((m) => m.type === 'data').at(-1).rows.map((entry) => entry.alias);
        try {
            assert.deepEqual(order(), ['alpha', 'bravo', 'charlie']);
            await client.sidebar.receive({ type: 'setSort', value: 'oldest' });
            // Hosts without a creation date follow the SSH config order.
            await client.waitFor(() => order().join() === 'charlie,alpha,bravo', 'oldest first');
            await client.sidebar.receive({ type: 'setSort', value: 'chaos' });
            assert.equal(client.app.store.readPreferences().sortHosts, 'oldest');

            await client.sidebar.receive({ type: 'setSort', value: 'custom' });
            await client.waitFor(() => client.app.store.readPreferences().sortHosts === 'custom', 'custom');
            await client.sidebar.receive({ type: 'move', host: row('charlie'), target: null, destinationGroup: null, relativeTo: row('alpha'), place: 'after' });
            await client.waitFor(() => order().join() === 'alpha,charlie,bravo', 'placed after alpha');
            await client.sidebar.receive({ type: 'move', host: row('bravo'), target: null, destinationGroup: null, relativeTo: row('alpha'), place: 'before' });
            await client.waitFor(() => order().join() === 'bravo,alpha,charlie', 'placed before alpha');
            assert.equal(client.app.localSnapshot().hosts.alpha.order, 1, 'the custom order is synchronized');
        } finally {
            client.dispose();
        }
    });
});

test('hidden menu items are a validated preference', async () => {
    const client = activateExtension();
    try {
        client.showSidebar();
        const { store } = client.views.sshOrganizer.app;
        assert.deepEqual(store.readPreferences().hiddenMenuItems, []);
        await store.writePreferences({ ...store.readPreferences(), hiddenMenuItems: ['host.duplicateHost', 'host.duplicateHost', 'group.warning'] });
        assert.deepEqual(store.readPreferences().hiddenMenuItems, ['host.duplicateHost', 'group.warning']);
        await assert.rejects(store.writePreferences({ ...store.readPreferences(), hiddenMenuItems: ['evil<script>'] }), /Invalid preferences/);
        await assert.rejects(store.writePreferences({ ...store.readPreferences(), hiddenMenuItems: 'host.open' }), /Invalid preferences/);
    } finally {
        client.dispose();
    }
});

test('a window without a folder knows its host when SSH Organizer opened it, also after a reload', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host prod-web\n    HostName web.example.com\n');
        const globalStorage = new Map([['organizer', { groups: [{ id: 'p', name: 'Production', warning: 'danger' }], hosts: { 'prod-web': { group: 'p' } } }]]);
        const local = openWindow(config, { globalStorage });
        const opened = [];
        local.commands.set('vscode.newWindow', (options) => opened.push(options.remoteAuthority));
        await local.run('open', { type: 'host', host: 'prod-web' });
        assert.deepEqual(opened, ['ssh-remote+prod-web']);
        assert.equal(local.statusBarItems.length, 0, 'the local window has no banner and leaves the note alone');

        // The new remote window has no folder open.
        const workspaceStorage = new Map();
        const remoteSettings = { userSettings: { 'remote.SSH.configFile': config, 'sshOrganizer.sync.interval': 0 }, remoteName: 'ssh-remote' };
        const remote = activateExtension({ globalStorage, workspaceStorage, ...remoteSettings });
        const banner = remote.statusBarItems.find((item) => item.id === 'sshOrganizer.connectionWarning');
        assert.equal(banner.visible, true);
        assert.equal(banner.text, '$(warning) Danger: Production');
        assert.equal(globalStorage.has('pendingConnection'), false, 'the note is claimed');

        // After a reload the window still knows its host; another remote window does not take it.
        remote.dispose();
        const reloaded = activateExtension({ globalStorage, workspaceStorage, ...remoteSettings });
        assert.equal(reloaded.statusBarItems[0].text, '$(warning) Danger: Production');
        const other = activateExtension({ globalStorage, workspaceStorage: new Map(), ...remoteSettings });
        assert.equal(other.statusBarItems.length, 0);

        // A note that is too old is ignored.
        globalStorage.set('pendingConnection', { alias: 'prod-web', at: Date.now() - 10 * 60 * 1000 });
        const late = activateExtension({ globalStorage, workspaceStorage: new Map(), ...remoteSettings });
        assert.equal(late.statusBarItems.length, 0);
        for (const client of [local, reloaded, other, late]) client.dispose();
    });
});

test('hosts that only arrived through sync are added locally when opened or edited', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host one\n    HostName one.example\n');
        const globalStorage = new Map([['syncTargets', {
            synced: { hostname: '203.0.113.5', user: 'root', port: 22 },
            other: { hostname: '203.0.113.6', port: 2222 },
        }]]);
        const client = openWindow(config, { globalStorage });
        try {
            // Opening a terminal asks once, then adds the host and runs ssh.
            client.dialogs.warnings.push(undefined);
            await client.run('openTerminal', { type: 'host', host: 'synced' });
            assert.equal(client.terminals.length, 0, 'declining opens nothing');
            assert.equal(readConnectionTargets(config).synced, undefined);
            client.dialogs.warnings.push('Add host');
            await client.run('openTerminal', { type: 'host', host: 'synced' });
            assert.deepEqual(readConnectionTargets(config).synced, { hostname: '203.0.113.5', user: 'root', port: 22 });
            assert.deepEqual(client.terminals[0].options.shellArgs, ['-F', config, 'synced']);
            assert.ok(readConnectionTargets(config).one, 'existing hosts are kept');

            // Test connection asks the same question instead of refusing.
            const third = { syncTargets: { synced: { hostname: '203.0.113.5' }, other: { hostname: '203.0.113.6', port: 2222 }, extra: { hostname: '203.0.113.8' } } };
            client.app.store.globalState.update('syncTargets', third.syncTargets);
            client.dialogs.warnings.push(undefined);
            await client.run('testConnection', { type: 'host', host: 'extra' });
            assert.equal(client.panels.filter((panel) => panel.viewType === 'sshOrganizerTestConnection').length, 0, 'declining opens nothing');
            client.dialogs.warnings.push('Add host');
            await client.run('testConnection', { type: 'host', host: 'extra' });
            assert.equal(readConnectionTargets(config).extra.hostname, '203.0.113.8');
            assert.equal(client.panels.filter((panel) => panel.viewType === 'sshOrganizerTestConnection').length, 1);

            // Saving the edit form of a synced-only host writes it with the entered values.
            await client.submitForm('editHost', hostRow('other'), { hostname: '203.0.113.7', user: 'deploy', port: 2200, identityFile: '', proxyJump: '' });
            assert.deepEqual(readConnectionTargets(config).other, { hostname: '203.0.113.7', user: 'deploy', port: 2200 });
            assert.equal(client.app.store.readRemoteTargets().other, undefined);
            assert.deepEqual(client.shown.errors, []);
        } finally {
            client.dispose();
        }
    });
});

test('icons: chosen from the menu for hosts and groups, validated, synchronized', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host db-1\n    HostName 10.0.0.5\nHost web\n    HostName 78.47.1.1\n');
        const client = openWindow(config);
        try {
            await client.submitForm('addGroup', undefined, 'Shop');
            const groupId = client.organizer().groups[0].id;
            await client.submitForm('icon', hostRow('web'), 'database');
            await client.submitForm('icon', groupRow(groupId), 'cloud');
            assert.equal(client.organizer().hosts.web.icon, 'database');
            assert.equal(client.organizer().groups[0].icon, 'cloud');
            assert.equal(client.app.localSnapshot().hosts.web.icon, 'database');
            await assert.rejects(client.submitForm('icon', hostRow('web'), 'folder'), /Unknown icon/);
            await assert.rejects(client.submitForm('icon', hostRow('web'), '<img>'), /Unknown icon/);

            // VS Code's menu: "Automatic / Default" removes the own icon again.
            await client.run('native.icon.auto', { webview: 'sshOrganizer', webviewSection: 'sshOrganizerRow', sshOrganizerKind: 'host', sshOrganizerNode: hostRow('web') });
            assert.equal(client.organizer().hosts.web.icon, undefined);

            const rows = client.sidebar.messages.filter((message) => message.type === 'data').pop().rows;
            const db = rows.find((row) => row.alias === 'db-1');
            assert.deepEqual([db.icon, db.provider], ['database', 'LAN'], 'without an own icon, the name chooses one');
            assert.equal(rows.find((row) => row.alias === 'web').provider, 'Hetzner');

            // Several hosts at once.
            await client.sidebar.receive({ type: 'bulk', action: 'icon', ids: [hostRow('web'), hostRow('db-1')], value: 'shield' });
            await client.waitFor(() => client.organizer().hosts['db-1']?.icon === 'shield', 'bulk icon');
            assert.equal(client.organizer().hosts.web.icon, 'shield');
        } finally {
            client.dispose();
        }
    });
});

test('disabling hides a host from ssh without losing it; connecting offers to enable it', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        const original = 'Host web\n    HostName web.example.com\n    User deploy\nHost db\n    HostName db.example.com\n';
        fs.writeFileSync(config, original);
        const client = openWindow(config);
        try {
            await client.submitForm('addGroup', undefined, 'Shop');
            const groupId = client.organizer().groups[0].id;
            await client.sidebar.receive({ type: 'move', host: hostRow('web'), hosts: [hostRow('web'), hostRow('db')], destinationGroup: groupId });
            await client.waitFor(() => client.organizer().hosts.db?.group === groupId, 'moved');

            await client.run('disableHost', { type: 'host', host: 'web' });
            assert.match(fs.readFileSync(config, 'utf8'), /^#ssh-organizer-disabled Host web$/m);
            assert.equal(readConnectionTargets(config).web, undefined, 'ssh no longer sees it');
            assert.ok(client.app.hasHost('web'), 'the sidebar still lists it');
            const row = () => client.sidebar.messages.filter((message) => message.type === 'data').pop()
                .rows.find((candidate) => candidate.type === 'group').children.find((candidate) => candidate.alias === 'web');
            assert.deepEqual([row().disabled, row().target.hostname], [true, 'web.example.com']);
            assert.equal(client.app.localSnapshot().targets.web.hostname, 'web.example.com', 'other computers keep its details');
            await assert.rejects(client.submitForm('editHost', hostRow('web'), { hostname: 'x.example.com', port: 22 }), /Enable it before editing/);

            // Connecting asks; declining changes nothing, accepting enables it again.
            client.dialogs.warnings.push(undefined);
            await client.run('openTerminal', { type: 'host', host: 'web' });
            assert.equal(client.terminals.length, 0);
            client.dialogs.warnings.push('Enable host');
            await client.run('openTerminal', { type: 'host', host: 'web' });
            assert.equal(client.terminals.length, 1);
            assert.equal(fs.readFileSync(config, 'utf8'), original, 'enabling restores the block exactly');

            // A whole group, after one confirmation.
            client.dialogs.warnings.push('Disable hosts');
            await client.run('disableHost', { type: 'group', id: groupId });
            assert.deepEqual(readHostAliasesOf(config), []);
            await client.run('enableHost', { type: 'group', id: groupId });
            assert.equal(fs.readFileSync(config, 'utf8'), original);

            // Deleting a disabled host removes its block too.
            await client.run('disableHost', { type: 'host', host: 'db' });
            client.dialogs.warnings.push('Delete host');
            await client.run('deleteHost', { type: 'host', host: 'db' });
            assert.doesNotMatch(fs.readFileSync(config, 'utf8'), /db\.example\.com/);
            assert.deepEqual(client.shown.errors, []);
        } finally {
            client.dispose();
        }
    });
});

function readHostAliasesOf(config) {
    return require('../src/ssh/config-reader').readHostAliases(config).hosts;
}

test('filter chips narrow the list; facets count hosts per tag, provider and group', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host a\n    HostName 10.0.0.1\nHost b\n    HostName 78.47.1.2\nHost c\n    HostName 3.3.3.3\n');
        const client = openWindow(config);
        try {
            const lastData = () => client.sidebar.messages.filter((message) => message.type === 'data').pop();
            assert.deepEqual(lastData().facets.providers, [{ name: 'AWS', hosts: 1 }, { name: 'Hetzner', hosts: 1 }, { name: 'LAN', hosts: 1 }]);
            await client.sidebar.receive({ type: 'filter', value: { providers: ['LAN', 'Hetzner'], tags: 'not a list', evil: ['x'] } });
            assert.deepEqual(lastData().rows.map((row) => row.alias), ['a', 'b']);
            assert.deepEqual(lastData().facets.active, { tags: [], providers: ['LAN', 'Hetzner'], groups: [] });
            await client.sidebar.receive({ type: 'filter', value: {} });
            assert.equal(lastData().rows.length, 3);
        } finally {
            client.dispose();
        }
    });
});

test('saved commands ask their questions, remember the answers, run as root and on several hosts', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host web\n    HostName web.example.com\nHost db\n    HostName db.example.com\n');
        const client = openWindow(config);
        try {
            const logs = { name: 'Logs', command: 'journalctl -u {{service:nginx}} -n {{lines}} --token {{api_token}}', root: true, after: 'close' };
            await client.submitForm('commands', hostRow('web'), [logs]);
            await client.submitForm('commands', hostRow('db'), [{ ...logs, root: false }]);

            client.dialogs.inputs.push('', '20', 'secret-value');
            await client.submitForm('runCommand', hostRow('web'), 0);
            const remote = client.terminals[0].options.shellArgs.at(-1);
            assert.match(remote, /^eval 'sudo sh -c '\\''journalctl -u nginx -n 20 --token secret-value'\\'''; status=\$\?/);
            assert.deepEqual(client.app.store.readCommandAnswers('web\u0000Logs'), { service: 'nginx', lines: '20' }, 'secrets are never remembered');

            // Cancelling a question runs nothing.
            client.dialogs.inputs.push(undefined);
            await client.submitForm('runCommand', hostRow('web'), 0);
            assert.equal(client.terminals.length, 1);

            // Several hosts: the command is chosen by name and the questions are asked once.
            client.dialogs.quickPicks.push((items) => {
                assert.deepEqual(items.map((item) => [item.label, item.description]), [['$(play) Logs', 'on 2 of 2 hosts']]);
                return items[0];
            });
            client.dialogs.inputs.push('php-fpm', '5', 't');
            await client.sidebar.receive({ type: 'bulk', action: 'runCommand', ids: [hostRow('web'), hostRow('db')], value: null });
            await client.waitFor(() => client.terminals.length === 3, 'two terminals');
            assert.deepEqual(client.terminals.slice(1).map((terminal) => terminal.options.name), ['web: Logs', 'db: Logs']);
            assert.match(client.terminals[2].options.shellArgs.at(-1), /^eval 'journalctl -u php-fpm -n 5 --token t'/);
        } finally {
            client.dispose();
        }
    });
});

test('Set up SSH key adds the chosen key to the host; the key file is checked on this computer', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        const key = path.join(directory, 'work key');
        fs.writeFileSync(config, 'Host web\n    HostName web.example.com\n    User deploy\n    IdentityFile ' + path.join(directory, 'missing') + '\n');
        fs.writeFileSync(key, 'private');
        fs.writeFileSync(key + '.pub', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGq3d0Y4k0j1Yy8m0Z0lQf8m8v6b0aJm1uR3fY8wq9Xk me\n');
        const client = openWindow(config);
        try {
            const webRow = () => client.sidebar.messages.filter((message) => message.type === 'data').pop().rows.find((row) => row.alias === 'web');
            assert.equal(webRow().keyMissing, path.join(directory, 'missing'));

            client.dialogs.quickPicks.push((items) => items.find((item) => item.action === 'browse'));
            client.dialogs.openDialogs.push([{ fsPath: key }]);
            await client.run('setUpKey', { type: 'host', host: 'web' });
            assert.deepEqual(client.shown.errors, []);
            const written = fs.readFileSync(config, 'utf8');
            assert.match(written, new RegExp('IdentityFile "' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"'));
            assert.match(written, /User deploy/);
            assert.equal(webRow().keyMissing, undefined);
            assert.match(client.shown.information.at(-1), /now uses .*work key.*Copy the public key/);
        } finally {
            client.dispose();
        }
    });
});

test('Home page: opened by command, lists hosts, and only runs permitted actions on known hosts', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host web\n    HostName web.example.com\n');
        const client = openWindow(config);
        try {
            await client.run('favorite', { type: 'host', host: 'web' });
            await client.run('home');
            const panel = client.panels.find((candidate) => candidate.viewType === 'sshOrganizerHome');
            assert.ok(panel, 'the Home page opened');
            assert.match(panel.webview.html, /script-src 'nonce-/);
            await panel.webview.receive({ type: 'ready' });
            const state = panel.webview.messages.find((message) => message.type === 'state').state;
            assert.deepEqual(state.favorites.map((card) => card.alias), ['web']);
            assert.deepEqual(state.counts, { hosts: 1, groups: 0, up: 0, down: 0 });

            await panel.webview.receive({ type: 'host', alias: 'web', action: 'openTerminal' });
            assert.equal(client.terminals.length, 1);
            await panel.webview.receive({ type: 'host', alias: 'web', action: 'deleteHost' });
            await panel.webview.receive({ type: 'host', alias: 'unknown', action: 'openTerminal' });
            assert.equal(client.terminals.length, 1, 'unknown actions and hosts are ignored');
            assert.ok(client.app.hasHost('web'));

            await panel.webview.receive({ type: 'openOnStartup', value: false });
            assert.equal(client.app.store.readPreferences().homeOnStartup, 'never');
            await client.run('home');
            assert.equal(client.panels.filter((candidate) => candidate.viewType === 'sshOrganizerHome').length, 1, 'opening again reveals the same page');
        } finally {
            client.dispose();
        }
    });
});

test('the version is remembered for What\'s New, and Ctrl+Shift+D reaches the sidebar', async () => {
    await withTempDir(async (directory) => {
        const config = path.join(directory, 'config');
        fs.writeFileSync(config, 'Host web\n    HostName web.example.com\n');
        const client = openWindow(config, { globalStorage: new Map([['lastVersion', '0.0.1']]) });
        try {
            await client.waitFor(() => client.app.store.readLastVersion() === require('../package.json').version, 'version stored');
            await client.run('listShortcut', 'duplicateHost');
            await client.run('listShortcut', 'deleteHost');
            assert.deepEqual(client.sidebar.messages.filter((message) => message.type === 'shortcut'), [{ type: 'shortcut', action: 'duplicateHost' }]);
        } finally {
            client.dispose();
        }
    });
});

test('the Home page opens by itself only in a window with nothing open, unless turned off', async () => {
    const homeOpened = async (options) => {
        const client = activateExtension({ userSettings: { 'sshOrganizer.sync.interval': 0 }, ...options });
        try {
            await new Promise((resolve) => setTimeout(resolve, 20));
            return client.panels.some((panel) => panel.viewType === 'sshOrganizerHome');
        } finally {
            client.dispose();
        }
    };
    const empty = { all: [{ tabs: [] }] };
    assert.equal(await homeOpened({ tabGroups: empty }), true);
    assert.equal(await homeOpened({ tabGroups: { all: [{ tabs: [{ label: 'notes.md' }] }] } }), false, 'a file is open');
    assert.equal(await homeOpened({ tabGroups: empty, workspaceFolders: [{ uri: { scheme: 'file', path: '/project' } }] }), false, 'a folder is open');
    assert.equal(await homeOpened({ tabGroups: empty, remoteName: 'ssh-remote' }), false, 'connected to a server');
    assert.equal(await homeOpened({}), false, 'without the tab API it cannot tell, so it stays closed');
    const off = new Map([['uiPreferences', { homeOnStartup: 'never' }]]);
    assert.equal(await homeOpened({ tabGroups: empty, globalStorage: off }), false, 'turned off');
});
