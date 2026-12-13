'use strict';
// "Quick Connect": a searchable list of every host and saved folder, opened with a shortcut.
const { findGroup, groupPath } = require('../organization/grouping');
const { suggestHostIcon } = require('../organization/host-icons');
const { detectProvider } = require('../organization/providers');

/** VS Code's own icons for the host icons of the sidebar. */
const CODICONS = {
    server: 'server', monitor: 'device-desktop', globe: 'globe', database: 'database', shield: 'shield', cloud: 'cloud',
    container: 'package', storage: 'archive', mail: 'mail', network: 'radio-tower', chart: 'graph', tools: 'tools',
    git: 'git-branch', chip: 'circuit-board', home: 'home', flask: 'beaker', terminal: 'terminal',
};
const { registerCommand, executeCommand } = require('./command-helpers');

const RECENT_SHOWN = 5;

/**
 * Build the Quick Connect entries: recent hosts first, then every host (sorted by group
 * and name) followed by its saved folders.
 * @param {import('../app').OrganizerApp} app
 * @returns {{ label: string, description?: string, detail?: string, node?: object, separator?: boolean }[]}
 */
function buildQuickConnectEntries(app) {
    const organizer = app.store.readOrganizer();
    const catalog = app.catalog();
    const metadataOf = (alias) => organizer.hosts[alias] || {};
    const displayName = (alias) => metadataOf(alias).label || alias;
    const groupOf = (alias) => {
        const group = findGroup(organizer, metadataOf(alias).group);
        return group ? groupPath(organizer, group) : '';
    };

    const autoIcons = app.store.readPreferences().autoIcons !== false;
    const statusOf = (alias) => app.reachability?.statusOf(alias);

    function hostEntry(alias) {
        const metadata = metadataOf(alias);
        const target = catalog.localTargets[alias] || catalog.remoteTargets[alias] || catalog.disabledTargets?.[alias] || {};
        const icon = metadata.icon || (autoIcons ? suggestHostIcon({ alias, label: metadata.label, hostname: target.hostname }) : undefined);
        const status = statusOf(alias);
        return {
            label: (metadata.favorite ? '$(star-full) ' : '$(' + (CODICONS[icon] || 'vm') + ') ') + displayName(alias),
            description: [
                metadata.label ? alias : '',
                target.hostname,
                detectProvider(target.hostname),
                status === 'down' ? '$(error) down' : '',
                catalog.disabledAliases?.has(alias) ? 'disabled' : '',
                ...(metadata.tags || []).map((tag) => '#' + tag),
            ].filter(Boolean).join(' · '),
            detail: groupOf(alias) || undefined,
            node: { type: 'host', host: alias },
        };
    }

    const entries = [];
    const recent = app.store.readRecentHosts().filter((alias) => catalog.aliases.includes(alias)).slice(0, RECENT_SHOWN);
    if (recent.length) entries.push({ label: 'Recent', separator: true }, ...recent.map(hostEntry));

    entries.push({ label: 'All hosts', separator: true });
    const sorted = [...catalog.aliases].sort((a, b) => groupOf(a).localeCompare(groupOf(b)) || displayName(a).localeCompare(displayName(b)));
    for (const alias of sorted) {
        entries.push(hostEntry(alias));
        for (const folder of metadataOf(alias).folders || []) {
            entries.push({
                label: '$(folder) ' + folder,
                description: displayName(alias),
                detail: groupOf(alias) || undefined,
                node: { type: 'folder', host: alias, folder },
            });
        }
    }
    return entries;
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 */
function registerQuickConnect(vscode, context, app) {
    const buttons = [
        { iconPath: new vscode.ThemeIcon('empty-window'), tooltip: 'Connect in new window', action: 'open' },
        { iconPath: new vscode.ThemeIcon('terminal'), tooltip: 'Open in terminal', action: 'openTerminal' },
    ];

    registerCommand(vscode, context, 'quickConnect', () => {
        const quickPick = vscode.window.createQuickPick();
        quickPick.title = 'SSH Organizer: Quick Connect';
        quickPick.placeholder = 'Type a host name, hostname, group or folder';
        quickPick.matchOnDescription = true;
        quickPick.matchOnDetail = true;
        quickPick.items = buildQuickConnectEntries(app).map((entry) => (entry.separator
            ? { label: entry.label, kind: vscode.QuickPickItemKind.Separator }
            : { ...entry, buttons }));

        const run = (action, item) => {
            quickPick.hide();
            if (item?.node) executeCommand(vscode, action, item.node);
        };
        quickPick.onDidAccept(() => {
            const defaultAction = app.store.readPreferences().defaultWindow === 'new' ? 'open' : 'openCurrent';
            run(defaultAction, quickPick.selectedItems[0]);
        });
        quickPick.onDidTriggerItemButton(({ item, button }) => run(button.action, item));
        quickPick.onDidHide(() => quickPick.dispose());
        quickPick.show();
    });
}

module.exports = { registerQuickConnect, buildQuickConnectEntries };
