'use strict';
// Persistence of organizer data and preferences in VS Code's global extension state.
//
// The storage keys below are part of the extension's compatibility contract: renaming
// one would make existing users lose their groups, colors or settings.
//
// Every read returns a fresh copy of the stored value. VS Code shares global state
// between windows, so re-reading before each change prevents one window from
// overwriting another window's edits with stale in-memory data.
const { decodeRemoteAuthorityHost, isValidHostAlias } = require('../ssh/hosts');

const STATE_KEYS = Object.freeze({
    organizer: 'organizer',
    remoteTargets: 'syncTargets',
    preferences: 'uiPreferences',
    dragSettings: 'dragSettings',
    localBackup: 'syncBackup',
    authorityMigrationBackup: 'authorityMigrationBackup',
    /** Recently connected hosts. Kept on this computer only; never synchronized. */
    recentHosts: 'recentHosts',
    /** When each host was last connected to (alias -> milliseconds). This computer only. */
    lastConnected: 'lastConnected',
    /** Windows connected to SSH hosts on this computer, renewed while they are open. */
    openWindows: 'openWindows',
    /** Last answers to the questions of saved commands (`{{name}}`). This computer only. */
    commandAnswers: 'commandAnswers',
    /** The version that ran last, to show What's New once after an update. */
    lastVersion: 'lastVersion',
});

/** Hosts whose last connection time is remembered; older entries are dropped. */
const MAX_LAST_CONNECTED = 2000;

/** How many recently connected hosts are remembered. */
const MAX_RECENT_HOSTS = 10;

const DEFAULT_PREFERENCES = Object.freeze({
    icon: 'monitor',
    density: 'compact',
    animations: true,
    defaultWindow: 'current',
    contextMenu: 'native',
    sortHosts: 'name',
    doubleClickToConnect: true,
    /** What connects to a host in the sidebar and on the Home page: a double-click, a single click, or neither. */
    clickToConnect: 'double',
    favorites: true,
    showRecent: true,
    rememberFolders: true,
    inheritColors: true,
    expandGroups: true,
    showTooltips: true,
    showGuides: true,
    checkReachability: false,
    /** Choose an icon from a host's name ("db-1" gets a database) when it has none of its own. */
    autoIcons: true,
    /** Show `user@host · provider` after each host's name. */
    showDetails: true,
    /** Open the Home page by itself: in a window without folder or connection, or never. */
    homeOnStartup: 'emptyWindow',
    /** Context menu items the user hid in the settings, e.g. `host.duplicateHost`. */
    hiddenMenuItems: Object.freeze([]),
});

const DEFAULT_DRAG_SETTINGS = Object.freeze({ grouping: true, dissolve: true });

const PREFERENCE_CHOICES = Object.freeze({
    icon: ['monitor', 'server', 'terminal'],
    density: ['compact', 'comfortable'],
    defaultWindow: ['current', 'new'],
    contextMenu: ['native', 'custom'],
    sortHosts: ['name', 'newest', 'oldest', 'custom'],
    homeOnStartup: ['emptyWindow', 'never'],
    clickToConnect: ['double', 'single', 'never'],
});
const BOOLEAN_PREFERENCES = ['animations', 'doubleClickToConnect', 'favorites', 'showRecent', 'rememberFolders', 'inheritColors', 'expandGroups', 'showTooltips', 'showGuides', 'checkReachability', 'autoIcons', 'showDetails'];

/** Answers remembered per host and command: at most this many entries. */
const MAX_COMMAND_ANSWERS = 500;

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/**
 * Older versions could store hosts under Remote - SSH's hex-encoded authority instead of
 * the alias. Merge such entries into the plain alias, combining their saved folders.
 */
function mergeEncodedHostKeys(hosts) {
    const result = { ...hosts };
    for (const key of Object.keys(hosts)) {
        const alias = decodeRemoteAuthorityHost(key);
        if (alias === key || !isValidHostAlias(alias)) continue;
        const encodedEntry = result[key];
        const plainEntry = result[alias] || {};
        result[alias] = {
            ...encodedEntry,
            ...plainEntry,
            folders: [...new Set([...(encodedEntry.folders || []), ...(plainEntry.folders || [])])],
        };
        delete result[key];
    }
    return result;
}

/** Validate preferences posted by the settings Webview and return only known keys. */
function validatePreferences(input) {
    // Preferences added in later versions may be missing from what an older page sends.
    const value = input && typeof input === 'object' ? { ...DEFAULT_PREFERENCES, ...input } : input;
    if (value && typeof value === 'object' && input.clickToConnect === undefined && input.doubleClickToConnect === false) value.clickToConnect = 'never';
    const valid = value
        && Object.entries(PREFERENCE_CHOICES).every(([key, choices]) => choices.includes(value[key]))
        && BOOLEAN_PREFERENCES.every((key) => typeof value[key] === 'boolean');
    const hidden = value?.hiddenMenuItems ?? [];
    const validHidden = Array.isArray(hidden) && hidden.length <= 200
        && hidden.every((key) => typeof key === 'string' && /^(host|folder|group|recent)\.[a-zA-Z]{1,40}$/.test(key));
    if (!valid || !validHidden) throw new Error('Invalid preferences');
    const result = {};
    for (const key of [...Object.keys(PREFERENCE_CHOICES), ...BOOLEAN_PREFERENCES]) result[key] = value[key];
    // Kept for older versions, which only know the double-click switch.
    result.doubleClickToConnect = result.clickToConnect === 'double';
    result.hiddenMenuItems = [...new Set(hidden)];
    return result;
}

function validateDragSettings(value) {
    if (typeof value?.grouping !== 'boolean' || typeof value?.dissolve !== 'boolean') throw new Error('Invalid drag settings');
    return { grouping: value.grouping, dissolve: value.dissolve };
}

class OrganizerStore {
    /** @param {import('vscode').Memento} globalState */
    constructor(globalState) {
        this.globalState = globalState;
        /** Incremented on every local write; used to detect changes during long operations. */
        this.revision = 0;
    }

    /** @returns {{ groups: object[], hosts: Record<string, object> }} */
    readOrganizer() {
        const stored = clone(this.globalState.get(STATE_KEYS.organizer)) || {};
        return {
            groups: Array.isArray(stored.groups) ? stored.groups : [],
            hosts: stored.hosts || {},
            /** Tags defined in the settings: `[{ name, color }]`. */
            tags: Array.isArray(stored.tags) ? stored.tags : [],
        };
    }

    async writeOrganizer(organizer) {
        this.revision++;
        const tags = organizer.tags?.length ? { tags: organizer.tags } : {};
        await this.globalState.update(STATE_KEYS.organizer, { groups: organizer.groups, hosts: organizer.hosts, ...tags });
    }

    /**
     * Apply `change` to freshly read organizer data and persist the result.
     * @template T
     * @param {(organizer: { groups: object[], hosts: object }) => T | Promise<T>} change
     * @returns {Promise<T>}
     */
    async updateOrganizer(change) {
        const organizer = this.readOrganizer();
        const result = await change(organizer);
        await this.writeOrganizer(organizer);
        return result;
    }

    /** Connection details received from other computers, keyed by alias. */
    readRemoteTargets() {
        return clone(this.globalState.get(STATE_KEYS.remoteTargets)) || {};
    }

    async writeRemoteTargets(targets) {
        this.revision++;
        await this.globalState.update(STATE_KEYS.remoteTargets, targets);
    }

    async forgetRemoteTarget(alias) {
        const targets = this.readRemoteTargets();
        if (!Object.hasOwn(targets, alias)) return;
        delete targets[alias];
        await this.writeRemoteTargets(targets);
    }

    readPreferences() {
        const stored = this.globalState.get(STATE_KEYS.preferences, {}) || {};
        // Before clickToConnect existed, turning off double-click meant: connect with Enter or the buttons only.
        const migrated = !stored.clickToConnect && stored.doubleClickToConnect === false ? { clickToConnect: 'never' } : {};
        return { ...DEFAULT_PREFERENCES, ...stored, ...migrated };
    }

    async writePreferences(value) {
        await this.globalState.update(STATE_KEYS.preferences, validatePreferences(value));
    }

    /** Aliases of recently connected hosts, most recent first. */
    readRecentHosts() {
        const stored = this.globalState.get(STATE_KEYS.recentHosts, []);
        return Array.isArray(stored) ? stored.filter(isValidHostAlias).slice(0, MAX_RECENT_HOSTS) : [];
    }

    /** Move `alias` to the front of the recent hosts and remember when it was connected. */
    async recordRecentHost(alias, now = Date.now()) {
        if (!isValidHostAlias(alias)) return;
        const recent = [alias, ...this.readRecentHosts().filter((existing) => existing !== alias)].slice(0, MAX_RECENT_HOSTS);
        await this.globalState.update(STATE_KEYS.recentHosts, recent);
        const times = Object.entries({ ...this.readLastConnected(), [alias]: now })
            .sort((a, b) => b[1] - a[1])
            .slice(0, MAX_LAST_CONNECTED);
        await this.globalState.update(STATE_KEYS.lastConnected, Object.fromEntries(times));
    }

    /** alias -> time of the last connection, in milliseconds. */
    readLastConnected() {
        const stored = this.globalState.get(STATE_KEYS.lastConnected, {});
        if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
        return Object.fromEntries(Object.entries(stored).filter(([alias, time]) => isValidHostAlias(alias) && Number.isFinite(time)));
    }

    /** windowId -> { alias, folder, at } of windows that announced themselves. */
    readOpenWindows() {
        const stored = this.globalState.get(STATE_KEYS.openWindows, {});
        if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
        return Object.fromEntries(Object.entries(stored).filter(([, entry]) => entry && isValidHostAlias(entry.alias)
            && typeof entry.folder === 'string' && Number.isFinite(entry.at)));
    }

    /** Add, renew or (with `entry` undefined) remove a window's entry; stale entries are dropped. */
    async writeWindowPresence(windowId, entry, staleAfterMs, now) {
        const entries = Object.entries(this.readOpenWindows()).filter(([id, existing]) => id !== windowId && now - existing.at <= staleAfterMs);
        if (entry) entries.push([windowId, entry]);
        await this.globalState.update(STATE_KEYS.openWindows, Object.fromEntries(entries));
    }

    /**
     * Remembered answers to a saved command's questions: `{ name: answer }`.
     * @param {string} key host alias and command, see `commandAnswerKey`
     */
    readCommandAnswers(key) {
        const stored = this.globalState.get(STATE_KEYS.commandAnswers, {});
        const answers = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored[key] : undefined;
        if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return {};
        return Object.fromEntries(Object.entries(answers).filter(([, answer]) => typeof answer === 'string'));
    }

    async writeCommandAnswers(key, answers) {
        const stored = this.globalState.get(STATE_KEYS.commandAnswers, {});
        const entries = Object.entries(stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {})
            .filter(([existing]) => existing !== key);
        entries.push([key, answers]);
        await this.globalState.update(STATE_KEYS.commandAnswers, Object.fromEntries(entries.slice(-MAX_COMMAND_ANSWERS)));
    }

    readLastVersion() {
        const stored = this.globalState.get(STATE_KEYS.lastVersion);
        return typeof stored === 'string' ? stored : undefined;
    }

    async writeLastVersion(version) {
        await this.globalState.update(STATE_KEYS.lastVersion, version);
    }

    async clearRecentHosts() {
        await this.globalState.update(STATE_KEYS.recentHosts, undefined);
    }

    readDragSettings() {
        return { ...DEFAULT_DRAG_SETTINGS, ...this.globalState.get(STATE_KEYS.dragSettings, {}) };
    }

    async writeDragSettings(value) {
        await this.globalState.update(STATE_KEYS.dragSettings, validateDragSettings(value));
    }

    readLocalBackup() {
        return clone(this.globalState.get(STATE_KEYS.localBackup));
    }

    async writeLocalBackup(snapshot) {
        await this.globalState.update(STATE_KEYS.localBackup, clone(snapshot));
    }

    /** One-time migration of hex-encoded host keys; the previous data is kept as a backup. */
    async migrateEncodedHostKeys() {
        const organizer = this.readOrganizer();
        const migrated = mergeEncodedHostKeys(organizer.hosts);
        if (JSON.stringify(migrated) === JSON.stringify(organizer.hosts)) return;
        await this.globalState.update(STATE_KEYS.authorityMigrationBackup, clone(organizer));
        await this.writeOrganizer({ ...organizer, hosts: migrated });
    }

    /**
     * Replace organizer data and synchronized targets with a validated snapshot.
     * The caller is responsible for backing up the previous state first.
     */
    async replaceWithSnapshot(snapshot) {
        await this.writeOrganizer({ groups: snapshot.groups, hosts: mergeEncodedHostKeys(snapshot.hosts), tags: snapshot.tags || [] });
        await this.writeRemoteTargets(snapshot.targets);
    }
}

module.exports = { OrganizerStore, STATE_KEYS, DEFAULT_PREFERENCES, mergeEncodedHostKeys, validatePreferences, validateDragSettings };
