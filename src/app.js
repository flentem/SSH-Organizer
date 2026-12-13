'use strict';
// Central services shared by commands and Webviews.
const fs = require('fs');
const { OrganizerStore } = require('./organization/store');
const { expandHome } = require('./ssh/config-reader');
const { buildHostCatalog } = require('./organization/catalog');
const { groupPath } = require('./organization/grouping');
const { tagUsage } = require('./organization/tags');
const { MENU_LAYOUT, SHORTCUTS } = require('./webviews/sidebar/row-actions');
const { HOST_ICON_CHOICES } = require('./organization/host-icons');
const { validateSnapshot, hashSnapshot } = require('./organization/snapshot');
const { SshConfigService } = require('./ssh/ssh-config-service');
const { computeSyncIndicator } = require('./sync/status');

const SYNC_SETTINGS_SECTION = 'sshOrganizer.sync';

/** Whether a key file from the SSH configuration exists on this computer. */
function keyFileExists(file) {
    try {
        return fs.existsSync(expandHome(file));
    } catch {
        return true;
    }
}
const DEFAULT_SYNC_INTERVAL_SECONDS = 300;

class OrganizerApp {
    /**
     * @param {typeof import('vscode')} vscode
     * @param {import('vscode').ExtensionContext} context
     */
    constructor(vscode, context) {
        this.vscode = vscode;
        this.context = context;
        this.store = new OrganizerStore(context.globalState);
        this.sshConfig = new SshConfigService(vscode);
        /** Lower-case sidebar search text. */
        this.searchText = '';
        /** @type {import('./sync/controller').SyncController} assigned during activation */
        this.sync = undefined;
        /** @type {ReturnType<import('./open-windows').createOpenWindowTracker> | undefined} assigned during activation */
        this.openWindows = undefined;
        /** The SSH host this window is connected to, if any; assigned during activation. */
        this.connectedHost = null;
        /** @type {ReturnType<import('./reachability').createReachabilityChecker> | undefined} assigned during activation */
        this.reachability = undefined;
        /** @type {ReturnType<import('./sync/engine').createSyncEngine>} assigned during activation */
        this.syncEngine = undefined;
        this.changeListeners = new Set();
    }

    /** Subscribe to "something changed, redraw" notifications. */
    onDidChange(listener) {
        this.changeListeners.add(listener);
        return { dispose: () => this.changeListeners.delete(listener) };
    }

    notifyChanged() {
        for (const listener of this.changeListeners) listener();
    }

    /** Re-read the SSH configuration from disk and redraw. */
    reloadSshConfig() {
        this.sshConfig.reload();
        this.notifyChanged();
    }

    catalog() {
        return buildHostCatalog({
            sshAliases: this.sshConfig.aliases,
            organizedHosts: this.store.readOrganizer().hosts,
            remoteTargets: this.store.readRemoteTargets(),
            localTargets: this.sshConfig.targets,
            localOptions: this.sshConfig.options,
            disabledHosts: this.sshConfig.disabled,
            keyFileExists,
        });
    }

    /** Every alias shown in the sidebar. */
    allHosts() {
        return this.catalog().aliases;
    }

    hasHost(alias) {
        return this.allHosts().includes(alias);
    }

    /**
     * Change organizer data, persist it, redraw and schedule synchronization.
     * @template T
     * @param {(organizer: { groups: object[], hosts: object }) => T} change
     * @returns {Promise<T>}
     */
    async updateOrganizer(change) {
        const result = await this.store.updateOrganizer(change);
        this.notifyChanged();
        this.sync?.schedule();
        return result;
    }

    /** Remember a host as recently connected (this computer only) and redraw. */
    async recordRecentHost(alias) {
        await this.store.recordRecentHost(alias);
        this.notifyChanged();
    }

    /** The validated snapshot that would be synchronized or exported right now. */
    localSnapshot() {
        const organizer = this.store.readOrganizer();
        return validateSnapshot({
            groups: organizer.groups,
            hosts: organizer.hosts,
            // A disabled host keeps its connection details on the other computers.
            targets: { ...this.store.readRemoteTargets(), ...this.sshConfig.disabledTargets(), ...this.sshConfig.readTargets() },
            ...(organizer.tags.length ? { tags: organizer.tags } : {}),
        });
    }

    /** True when the local snapshot differs from the last synchronized baseline. */
    hasPendingChanges() {
        try {
            const organizer = this.store.readOrganizer();
            const snapshot = validateSnapshot({
                groups: organizer.groups,
                hosts: organizer.hosts,
                targets: { ...this.store.readRemoteTargets(), ...this.sshConfig.disabledTargets(), ...this.sshConfig.targets },
                ...(organizer.tags.length ? { tags: organizer.tags } : {}),
            });
            return hashSnapshot(snapshot) !== this.syncEngine.baselineHash();
        } catch {
            return true;
        }
    }

    syncIndicator() {
        return computeSyncIndicator({
            provider: this.syncEngine.currentProvider(),
            hasPendingChanges: this.syncEngine.currentProvider() !== 'local' && this.hasPendingChanges(),
            syncing: this.sync.syncing,
            statusKind: this.sync.statusKind,
            statusText: this.sync.statusText,
        });
    }

    /**
     * Replace local organizer data with a validated snapshot (download, import or restore).
     * The previous local snapshot is kept as the local backup.
     */
    async replaceLocal(snapshot) {
        const validated = validateSnapshot(snapshot);
        const revisionBefore = this.store.revision;
        await this.store.writeLocalBackup(this.localSnapshot());
        if (revisionBefore !== this.store.revision) throw new Error('Local configuration changed; retry');
        await this.store.replaceWithSnapshot(validated);
        this.notifyChanged();
    }

    syncIntervalSeconds() {
        return this.vscode.workspace.getConfiguration(SYNC_SETTINGS_SECTION).get('interval', DEFAULT_SYNC_INTERVAL_SECONDS);
    }

    async saveSyncInterval(seconds) {
        await this.vscode.workspace.getConfiguration(SYNC_SETTINGS_SECTION).update('interval', seconds, this.vscode.ConfigurationTarget.Global);
    }

    /** State shared with both Webviews. Never contains secrets. */
    webviewState() {
        const organizer = this.store.readOrganizer();
        const catalog = this.catalog();
        return {
            syncIndicator: this.syncIndicator(),
            provider: this.syncEngine.currentProvider(),
            storageConfig: this.syncEngine.currentConfig(),
            preferences: this.store.readPreferences(),
            interval: this.syncIntervalSeconds(),
            groups: organizer.groups.map((group) => ({ id: group.id, name: groupPath(organizer, group), parent: group.parent || null })),
            missing: Object.keys(catalog.remoteTargets).filter((alias) => !catalog.localAliases.has(alias)),
            counts: {
                hosts: catalog.aliases.length,
                groups: organizer.groups.length,
                folders: Object.values(organizer.hosts).reduce((total, host) => total + (host.folders || []).length, 0),
            },
            drag: this.store.readDragSettings(),
            /** Tags defined in the settings, and how many hosts use each tag. */
            tags: organizer.tags,
            tagUsage: tagUsage(organizer),
            /** The context menus, for the SSH Organizer menu and the menu customizer. */
            menuLayout: MENU_LAYOUT,
            /** Icons a host or group can have: [name, label, default color]. */
            iconChoices: HOST_ICON_CHOICES,
            /** Keyboard shortcuts of the list, for the menus and the settings page. */
            shortcuts: SHORTCUTS,
        };
    }

    statusDetail() {
        return this.syncIndicator().detail;
    }
}

module.exports = { OrganizerApp };
