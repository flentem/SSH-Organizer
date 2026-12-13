'use strict';
// Extension-host side of the Home page: every host one click away, favorites and recent
// hosts first, then each group. It opens by itself in a window with no folder, file or
// connection open (unless turned off), which is when someone is about to go somewhere.
//
// The page only ever names hosts by alias; every alias and action it sends is checked.
const path = require('path');
const { buildSidebarRows } = require('../../organization/tree');
const { renderWebviewHtml, webviewOptions } = require('../shared/webview-html');

const PANEL_TYPE = 'sshOrganizerHome';
const PANEL_TITLE = 'SSH Organizer — Home';

/** Actions the page may run on a host, as `sshOrganizer.<action>` commands. */
const HOST_ACTIONS = new Set(['open', 'openCurrent', 'openTerminal', 'runCommand', 'favorite', 'testConnection']);

/** Fields of a host row the page shows. */
function cardOf(row) {
    return {
        alias: row.alias,
        label: row.label,
        description: row.description,
        target: row.target,
        provider: row.provider,
        tags: row.tags || [],
        favorite: row.favorite,
        icon: row.icon,
        iconColor: row.iconColor,
        ownColor: row.ownColor,
        color: row.color,
        reachable: row.reachable,
        lastConnected: row.lastConnected,
        disabled: row.disabled,
        missing: row.missing,
        openWindow: row.openWindow,
        hasCommands: Boolean(row.commands?.length),
    };
}

/** Groups as nested sections: `{ id, name, color, icon, hostCount, downCount, hosts, groups }`. */
function sectionOf(row) {
    return {
        id: row.id,
        name: row.label,
        color: row.color,
        icon: row.icon,
        hostCount: row.hostCount || 0,
        downCount: row.downCount || 0,
        hosts: row.children.filter((child) => child.type === 'host').map(cardOf),
        groups: row.children.filter((child) => child.type === 'group').map(sectionOf),
    };
}

/**
 * Everything the page shows.
 * @param {import('../../app').OrganizerApp} app
 */
function buildHomeState(app) {
    const preferences = app.store.readPreferences();
    const { rows } = buildSidebarRows({
        organizer: app.store.readOrganizer(),
        catalog: app.catalog(),
        filter: '',
        // Favorites and Recent always have a section here.
        preferences: { ...preferences, favorites: true, showRecent: true },
        recentHosts: app.store.readRecentHosts(),
        lastConnected: app.store.readLastConnected(),
        openAliases: new Set(app.openWindows ? app.openWindows.openWindows().keys() : []),
        reachability: (alias) => app.reachability?.statusOf(alias),
        reachabilityDetail: (alias) => app.reachability?.detailOf?.(alias),
    });
    const section = (type) => rows.find((row) => row.type === type)?.children.map(cardOf) || [];
    const groups = rows.filter((row) => row.type === 'group').map(sectionOf);
    const ungrouped = rows.filter((row) => row.type === 'host').map(cardOf);
    const all = new Map();
    const visit = (entries) => {
        for (const row of entries) {
            if (row.type === 'host') all.set(row.alias, row);
            visit(row.children || []);
        }
    };
    visit(rows);
    const hosts = [...all.values()];
    return {
        favorites: section('favorites'),
        recent: section('recent'),
        groups,
        ungrouped,
        counts: {
            hosts: hosts.length,
            groups: app.store.readOrganizer().groups.length,
            up: hosts.filter((row) => row.reachable === 'up').length,
            down: hosts.filter((row) => row.reachable === 'down').length,
        },
        checkEnabled: preferences.checkReachability === true,
        defaultWindow: preferences.defaultWindow,
        clickToConnect: preferences.clickToConnect,
        openOnStartup: preferences.homeOnStartup !== 'never',
        tags: app.store.readOrganizer().tags,
        iconChoices: app.webviewState().iconChoices,
    };
}

class HomePanel {
    /**
     * @param {typeof import('vscode')} vscode
     * @param {import('../../app').OrganizerApp} app
     * @param {{ runAction: (action: string, node?: object) => Promise<unknown>, editHost: (alias: string) => void, savePreferences: (changes: object) => Promise<void> }} handlers
     */
    constructor(vscode, app, handlers) {
        this.vscode = vscode;
        this.app = app;
        this.handlers = handlers;
        /** @type {import('vscode').WebviewPanel | undefined} */
        this.panel = undefined;
        this.ready = false;
    }

    open() {
        if (this.panel) {
            this.panel.reveal();
            return;
        }
        const { vscode } = this;
        this.panel = vscode.window.createWebviewPanel(PANEL_TYPE, PANEL_TITLE, vscode.ViewColumn.One, webviewOptions(vscode));
        this.panel.iconPath = vscode.Uri.file(path.join(__dirname, '..', '..', '..', 'media', 'icon.png'));
        this.panel.webview.html = renderWebviewHtml(this.panel.webview, vscode, 'home/home.html');
        this.panel.onDidDispose(() => {
            this.panel = undefined;
            this.ready = false;
        });
        this.panel.webview.onDidReceiveMessage((message) => this.handleMessage(message));
    }

    /** Push fresh data to the page, if it is open. */
    update() {
        if (this.panel && this.ready) this.panel.webview.postMessage({ type: 'state', state: buildHomeState(this.app) });
    }

    async handleMessage(message) {
        if (!message || typeof message !== 'object') return;
        try {
            switch (message.type) {
                case 'ready':
                    this.ready = true;
                    this.update();
                    return;
                case 'host': {
                    if (typeof message.alias !== 'string' || !this.app.hasHost(message.alias)) return;
                    if (message.action === 'edit') {
                        this.handlers.editHost(message.alias);
                        return;
                    }
                    if (!HOST_ACTIONS.has(message.action)) return;
                    await this.handlers.runAction(message.action, { type: 'host', host: message.alias });
                    return;
                }
                case 'addHost':
                    await this.handlers.runAction('newHost');
                    return;
                case 'checkStatus':
                    if (!this.app.store.readPreferences().checkReachability) {
                        await this.handlers.savePreferences({ checkReachability: true });
                    }
                    await this.app.reachability?.checkNow();
                    return;
                case 'openOnStartup':
                    if (typeof message.value !== 'boolean') return;
                    await this.handlers.savePreferences({ homeOnStartup: message.value ? 'emptyWindow' : 'never' });
                    return;
                case 'settings':
                    await this.handlers.runAction('configureSync');
                    return;
                default:
                    return;
            }
        } catch (error) {
            this.vscode.window.showErrorMessage('SSH Organizer: ' + error.message);
        }
    }

    dispose() {
        this.panel?.dispose();
    }
}

/**
 * True when this window has nothing open: no folder, no remote connection and no editor tabs.
 * Windows that cannot tell (an older VS Code without the tab API) never open the page.
 * @param {typeof import('vscode')} vscode
 */
function isEmptyWindow(vscode) {
    const groups = vscode.window.tabGroups?.all;
    if (!groups) return false;
    return !vscode.workspace.workspaceFolders?.length && !vscode.env.remoteName && !groups.some((group) => group.tabs.length);
}

module.exports = { HomePanel, buildHomeState, isEmptyWindow, PANEL_TYPE, HOST_ACTIONS };
