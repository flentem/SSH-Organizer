'use strict';
// Extension entry point: creates the services, Webviews and commands and connects them.
//
// Architecture overview (see docs/ARCHITECTURE.md for details):
//   app.js                  shared state: organizer store, SSH configuration, sync status
//   organization/           groups, hosts, snapshots and the sidebar tree (no VS Code API)
//   ssh/                    reading and conservatively editing the OpenSSH configuration
//   sync/                   encryption, synchronization engine and storage providers
//   webviews/               sidebar view and settings editor (HTML, CSS and browser scripts)
//   commands/               VS Code commands, grouped by area
const vscode = require('vscode');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const { OrganizerApp } = require('./app');
const { moveHost, moveGroup } = require('./organization/grouping');
const { requireTagDefinitions, saveTagDefinitions } = require('./organization/tags');
const { SORT_ORDERS, hostComparator, placeHosts } = require('./organization/host-order');
const { createSyncEngine } = require('./sync/engine');
const { SyncController } = require('./sync/controller');
const { SidebarViewProvider, VIEW_ID } = require('./webviews/sidebar/sidebar-view');
const { SettingsPanel } = require('./webviews/settings/settings-panel');
const { executeCommand } = require('./commands/command-helpers');
const { createHostService, registerHostCommands } = require('./commands/host-commands');
const { registerConnectionCommands, rememberCurrentFolder } = require('./commands/connection-commands');
const { registerOrganizationCommands, createOrganizationFormHandlers, addExistingAlias } = require('./commands/organization-commands');
const { registerSyncCommands } = require('./commands/sync-commands');
const { registerNativeMenuCommands } = require('./commands/native-menu-commands');
const { registerCopyCommands } = require('./commands/copy-commands');
const { registerQuickConnect } = require('./commands/quick-connect');
const { createBulkActionHandler } = require('./commands/bulk-actions');
const { registerImportCommands } = require('./commands/import-commands');
const { registerSavedCommands } = require('./commands/saved-commands');
const { registerPortForwards } = require('./commands/port-forwards');
const { registerConfigCheck } = require('./commands/config-check-commands');
const { registerKeyCommands } = require('./commands/key-commands');
const { registerTestConnection } = require('./commands/test-connection-commands');
const { HomePanel, isEmptyWindow } = require('./webviews/home/home-panel');
const { WhatsNewPanel, releasesBetween } = require('./whats-new');
const { registerCommand } = require('./commands/command-helpers');
const { isValidIdentityFile } = require('./ssh/hosts');
const { createConnectionWarning } = require('./connection-warning');
const { warnAboutLegacyExtensions } = require('./legacy-extensions');
const { createOpenWindowTracker } = require('./open-windows');
const { resolveConnectedHost } = require('./connected-host');
const { createReachabilityChecker } = require('./reachability');
const { version } = require('../package.json');

/** @param {import('vscode').ExtensionContext} context */
function activate(context) {
    const app = new OrganizerApp(vscode, context);
    app.connectedHost = resolveConnectedHost(vscode, context);
    app.store.migrateEncodedHostKeys().catch(() => {});

    const syncEngine = createSyncEngine(context, {
        sshConfigFile: () => app.sshConfig.configFile(),
        localSnapshot: () => app.localSnapshot(),
        replaceLocal: (snapshot) => app.replaceLocal(snapshot),
        reportStatus: (text, kind) => syncController.setStatus(text, kind),
        confirm: (message, ...choices) => vscode.window.showWarningMessage(message, { modal: true }, ...choices),
        saveInterval: (seconds) => app.saveSyncInterval(seconds),
    });
    const syncController = new SyncController({
        engine: syncEngine,
        onChange: () => app.notifyChanged(),
        beforeRun: () => app.sshConfig.reload(),
        showError: (message) => vscode.window.showErrorMessage('SSH Organizer: ' + message),
        intervalSeconds: () => app.syncIntervalSeconds(),
    });
    app.syncEngine = syncEngine;
    app.sync = syncController;
    app.openWindows = createOpenWindowTracker(vscode, app);
    app.reachability = createReachabilityChecker(app);

    const hosts = createHostService(app);
    const formHandlers = {
        ...createOrganizationFormHandlers(app),
        ...registerSavedCommands(vscode, context, app),
        ...registerPortForwards(vscode, context, app),
        newHost: (node, value) => hosts.createHost(value),
        editHost: (node, value) => hosts.editHost(node, value),
        duplicateHost: (node, value) => hosts.duplicateHost(node, value),
    };

    const sidebar = new SidebarViewProvider(vscode, app, {
        runAction: (action, node) => executeCommand(vscode, action, node),
        submitForm: (action, node, value) => formHandlers[action](node, value),
        moveHosts: (aliases, target, placement) => moveHostsByDrag(app, aliases, target, placement),
        setSort: async (sortOrder) => {
            if (!SORT_ORDERS.includes(sortOrder)) return;
            await app.store.writePreferences({ ...app.store.readPreferences(), sortHosts: sortOrder });
            app.notifyChanged();
        },
        moveGroup: (groupId, placement) => app.updateOrganizer((organizer) => moveGroup(organizer, groupId, placement)),
        runBulk: createBulkActionHandler(vscode, app, hosts),
        pickIdentityFile: () => pickIdentityFile(),
    });

    const settingsPanel = new SettingsPanel(vscode, {
        getState: () => ({ ...app.webviewState(), version }),
        getStatus: () => app.statusDetail(),
        saveSync: (value) => saveSyncSettings(app, value),
        testSync: (value) => testSyncSettings(app, value),
        savePreferences: async (value) => {
            await app.store.writePreferences(value);
            app.reachability.update();
            app.notifyChanged();
        },
        saveTags: (value) => app.updateOrganizer((organizer) => saveTagDefinitions(organizer, requireTagDefinitions(value))),
        saveDrag: async (value) => {
            await app.store.writeDragSettings(value);
            app.notifyChanged();
        },
        addHost: (alias) => addExistingAlias(app, alias),
        runAction: (action) => executeCommand(vscode, action),
    });

    const savePreferenceChanges = async (changes) => {
        await app.store.writePreferences({ ...app.store.readPreferences(), ...changes });
        app.reachability.update();
        app.notifyChanged();
    };
    const editInSidebar = async (alias) => {
        await executeCommand(vscode, 'focus');
        sidebar.openHostForm('editHost', alias);
    };
    const homePanel = new HomePanel(vscode, app, {
        runAction: (action, node) => executeCommand(vscode, action, node),
        editHost: (alias) => editInSidebar(alias),
        savePreferences: savePreferenceChanges,
    });
    const whatsNewPanel = new WhatsNewPanel(vscode, {
        run: (feature) => (feature.page
            ? settingsPanel.open(feature.page)
            : executeCommand(vscode, feature.command)),
    });

    context.subscriptions.push(
        settingsPanel,
        homePanel,
        whatsNewPanel,
        syncController,
        app.openWindows,
        app.reachability,
        app.onDidChange(() => {
            sidebar.render();
            settingsPanel.update();
            homePanel.update();
        }),
        vscode.window.registerWebviewViewProvider(VIEW_ID, sidebar),
        createConnectionWarning(vscode, app),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration('sshOrganizer.sync.interval')) syncController.startTimer();
            if (event.affectsConfiguration('remote.SSH.configFile')) app.reloadSshConfig();
        }),
    );

    registerConnectionCommands(vscode, context, app, sidebar);
    registerOrganizationCommands(vscode, context, app);
    registerHostCommands(vscode, context, hosts, sidebar);
    registerSyncCommands(vscode, context, app, settingsPanel);
    registerCopyCommands(vscode, context, app);
    registerQuickConnect(vscode, context, app);
    registerImportCommands(vscode, context, app);
    registerConfigCheck(vscode, context, app);
    registerNativeMenuCommands(vscode, context, sidebar);
    registerKeyCommands(vscode, context, app, { pickIdentityFile: () => pickIdentityFile() });
    registerTestConnection(vscode, context, app, sidebar);
    registerCommand(vscode, context, 'home', () => homePanel.open());
    registerCommand(vscode, context, 'whatsNew', () => {
        if (!whatsNewPanel.open(releasesBetween(undefined, version))) vscode.window.showInformationMessage('SSH Organizer ' + version + ': nothing new to show.');
    });
    // Keyboard shortcuts VS Code itself would otherwise take (see `keybindings` in package.json).
    registerCommand(vscode, context, 'listShortcut', (action) => {
        if (['duplicateHost'].includes(action)) sidebar.post({ type: 'shortcut', action });
    });

    app.reloadSshConfig();
    warnAboutLegacyExtensions(vscode).catch(() => {});
    app.reachability.update();

    syncEngine.removeLegacySettings().then(
        () => {
            syncController.startTimer();
            if (syncEngine.currentProvider() !== 'local') syncController.run(false);
            else syncController.setStatus('Local only');
        },
        (error) => syncController.setStatus('Settings cleanup failed — ' + error.message),
    );

    // Folders opened in a remote window become shortcuts of their host: when the window opens
    // (opening a folder reloads it), and when folders are added to the workspace later.
    const rememberFolders = () => {
        if (app.store.readPreferences().rememberFolders) rememberCurrentFolder(vscode, app).catch(() => {});
    };
    rememberFolders();
    context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders?.(rememberFolders) || { dispose() {} });
    // A window opened on an SSH host, also through Remote - SSH itself, counts as recent.
    if (app.connectedHost) app.recordRecentHost(app.connectedHost.alias).catch(() => {});

    showStartupPages(app, { homePanel, whatsNewPanel }).catch(() => {});
}

/**
 * After an update that brought features, show What's New once. Otherwise, in a window with
 * nothing open, show the Home page (unless turned off).
 */
async function showStartupPages(app, { homePanel, whatsNewPanel }) {
    const previous = app.store.readLastVersion();
    if (previous !== version) await app.store.writeLastVersion(version);
    // A first install gets the walkthrough from VS Code instead.
    if (previous && previous !== version && whatsNewPanel.open(releasesBetween(previous, version))) return;
    if (app.store.readPreferences().homeOnStartup !== 'never' && isEmptyWindow(vscode)) homePanel.open();
}

/**
 * Apply a drop of one or more hosts from the sidebar. Dropping on another host's
 * folder-plus icon puts all of them in one new group with that host.
 * @param {string[]} aliases
 * @param {{ relativeTo: string, place: 'before' | 'after' } | undefined} placement position in the custom order
 * @returns {Promise<string | undefined>} id of a newly created group to reveal
 */
async function moveHostsByDrag(app, aliases, target, placement) {
    if (!aliases.length || !aliases.every((alias) => app.hasHost(alias))) return undefined;
    const dragSettings = app.store.readDragSettings();
    if (target?.type === 'host' && (!app.hasHost(target.host) || !dragSettings.grouping || aliases.includes(target.host))) return undefined;
    if (target?.type === 'group' && !app.store.readOrganizer().groups.some((group) => group.id === target.id)) return undefined;
    const createdGroup = await app.updateOrganizer((organizer) => {
        const [first, ...others] = aliases;
        const created = moveHost(organizer, first, target, crypto.randomUUID, dragSettings.dissolve);
        // The other hosts follow the first one: into the new group, or wherever it went.
        const firstGroup = organizer.hosts[first]?.group || null;
        const destination = firstGroup ? { type: 'group', id: firstGroup } : null;
        for (const alias of others) moveHost(organizer, alias, destination, crypto.randomUUID, dragSettings.dissolve);
        if (placement && app.store.readPreferences().sortHosts === 'custom') {
            // The hosts of the destination group, in their current custom order.
            const metadataOf = (alias) => organizer.hosts[alias] || {};
            const siblings = app.allHosts()
                .filter((alias) => (metadataOf(alias).group || null) === (metadataOf(placement.relativeTo).group || null))
                .sort(hostComparator('custom', metadataOf, (alias) => metadataOf(alias).label || alias, new Map()));
            placeHosts(organizer, siblings, aliases, placement);
        }
        return created;
    });
    return app.store.readPreferences().expandGroups ? createdGroup || undefined : undefined;
}

/**
 * Let the user choose a private key file for the host form. Paths inside the home folder
 * are written as `~/...` so the configuration stays readable and portable.
 * @returns {Promise<string | undefined>}
 */
async function pickIdentityFile() {
    const home = os.homedir();
    const chosen = await vscode.window.showOpenDialog({
        title: 'Choose the private key file',
        openLabel: 'Use key file',
        canSelectMany: false,
        defaultUri: vscode.Uri.file(path.join(home, '.ssh')),
    });
    const file = chosen?.[0]?.fsPath;
    if (!file) return undefined;
    if (file.endsWith('.pub')) throw new Error('Choose the private key, not the .pub file');
    const inHome = file.startsWith(home + path.sep);
    const value = inHome ? '~/' + file.slice(home.length + 1).split(path.sep).join('/') : file;
    if (!isValidIdentityFile(value)) throw new Error('This file path cannot be used in the SSH configuration');
    return value;
}

/** Save synchronization settings, then synchronize once so problems surface immediately. */
async function saveSyncSettings(app, value) {
    await app.sync.exclusive(() => app.syncEngine.configure(value));
    if (value?.provider === 'local') {
        app.sync.setStatus('Local only');
        return { message: 'Local-only mode enabled.' };
    }
    try {
        await app.sync.run(true, true);
        return { message: 'Settings saved. ' + app.sync.statusText };
    } catch (error) {
        throw new Error('Settings saved, but synchronization failed: ' + error.message);
    }
}

/** Check settings without saving them. */
async function testSyncSettings(app, value) {
    await app.sync.exclusive(() => app.syncEngine.verify(value));
    if (value.provider === 'local') return { message: 'Local-only mode needs no connection.' };
    if (value.provider === 'vscode') return { message: 'Local Settings Sync snapshot checked. VS Code manages account sign-in and delivery.' };
    return { message: 'Storage read and master key check passed. Write access has not been tested.' };
}

function deactivate() {}

module.exports = { activate, deactivate };
