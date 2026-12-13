'use strict';
// Commands behind VS Code's native context menu on sidebar rows (`webview/context` in
// package.json). VS Code passes the row's data-vscode-context; the sidebar resolves it.
const { registerCommand } = require('./command-helpers');
const { HOST_ICONS } = require('../organization/host-icons');

const NATIVE_ACTIONS = [
    'openCurrent', 'open', 'openTerminal', 'copyHostname', 'copyAlias', 'copySshCommand', 'copyAsSshConfig', 'copyPath', 'openLink', 'notes', 'runCommand', 'commands', 'startForward', 'forwards', 'tags', 'addFolder', 'addGroup', 'move', 'favorite', 'rename',
    'forgetHost', 'editHost', 'duplicateHost', 'deleteHost', 'removeFolder', 'deleteGroup', 'clearRecent',
    'testConnection', 'setUpKey', 'disableHost', 'enableHost',
];

/** Color submenu entries; null resets the color, 'custom' opens the HEX form. */
const NATIVE_COLORS = {
    blue: '#60a5fa',
    green: '#4ade80',
    yellow: '#facc15',
    orange: '#fb923c',
    red: '#f87171',
    purple: '#c084fc',
    pink: '#f472b6',
    cyan: '#22d3ee',
    gray: '#94a3b8',
    inherit: null,
    custom: 'custom',
};

/** Connection warning submenu entries for groups. */
const NATIVE_WARNINGS = { none: null, caution: 'caution', danger: 'danger' };

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../webviews/sidebar/sidebar-view').SidebarViewProvider} sidebar
 */
function registerNativeMenuCommands(vscode, context, sidebar) {
    for (const action of NATIVE_ACTIONS) {
        registerCommand(vscode, context, 'native.' + action, (rowContext) => sidebar.runNativeMenuAction(action, rowContext));
    }
    // Same actions under a different title: "SSH Config" in the host's Copy submenu, and
    // "Rename…" for groups (hosts have "Display Name…" in their Edit submenu).
    registerCommand(vscode, context, 'native.copyHostSshConfig', (rowContext) => sidebar.runNativeMenuAction('copyAsSshConfig', rowContext));
    registerCommand(vscode, context, 'native.renameGroup', (rowContext) => sidebar.runNativeMenuAction('rename', rowContext));
    registerCommand(vscode, context, 'native.disableGroupHosts', (rowContext) => sidebar.runNativeMenuAction('disableHost', rowContext));
    registerCommand(vscode, context, 'native.enableGroupHosts', (rowContext) => sidebar.runNativeMenuAction('enableHost', rowContext));
    // "Automatic / Default" removes the own icon: hosts get one from their name, groups the folder.
    registerCommand(vscode, context, 'native.icon.auto', (rowContext) => sidebar.runNativeMenuAction('icon', rowContext, null));
    for (const name of HOST_ICONS) {
        registerCommand(vscode, context, 'native.icon.' + name, (rowContext) => sidebar.runNativeMenuAction('icon', rowContext, name));
    }
    for (const [name, level] of Object.entries(NATIVE_WARNINGS)) {
        registerCommand(vscode, context, 'native.warning.' + name, (rowContext) => sidebar.runNativeMenuAction('warning', rowContext, level));
    }
    for (const [name, color] of Object.entries(NATIVE_COLORS)) {
        registerCommand(vscode, context, 'native.color.' + name, (rowContext) => sidebar.runNativeMenuAction('color', rowContext, color));
    }
}

module.exports = { registerNativeMenuCommands, NATIVE_ACTIONS, NATIVE_COLORS, NATIVE_WARNINGS };
