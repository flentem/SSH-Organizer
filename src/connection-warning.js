'use strict';
// A status bar banner in windows connected to a host whose group has a connection warning
// (for example "Production"), so it is obvious which window can do damage.
//
// VS Code has no API to recolor a single window without writing settings files (possibly on
// the server), so the banner uses the status bar's own warning and error colors instead.
const { connectionWarningFor, groupPath } = require('./organization/grouping');
const { hostAliasFromRemoteUri } = require('./ssh/hosts');

const LABELS = { caution: 'Caution', danger: 'Danger' };
const BACKGROUNDS = { caution: 'statusBarItem.warningBackground', danger: 'statusBarItem.errorBackground' };

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('./app').OrganizerApp} app
 * @returns {import('vscode').Disposable}
 */
function createConnectionWarning(vscode, app) {
    const alias = hostAliasFromRemoteUri(vscode.workspace.workspaceFolders?.[0]?.uri);
    if (!alias) return { dispose() {} };

    // High priority: shown at the far left, next to the remote indicator.
    const item = vscode.window.createStatusBarItem('sshOrganizer.connectionWarning', vscode.StatusBarAlignment.Left, 10000);
    item.name = 'SSH Organizer: Connection Warning';
    item.command = 'sshOrganizer.focus';

    function update() {
        const organizer = app.store.readOrganizer();
        const warning = connectionWarningFor(organizer, alias);
        if (!warning) {
            item.hide();
            return;
        }
        const path = groupPath(organizer, warning.group);
        const name = organizer.hosts[alias]?.label || alias;
        item.text = '$(warning) ' + LABELS[warning.level] + ': ' + path;
        item.tooltip = 'Connected to ' + name + ' in ' + path + ', marked "' + LABELS[warning.level] + '" in SSH Organizer.';
        item.backgroundColor = new vscode.ThemeColor(BACKGROUNDS[warning.level]);
        item.show();
    }

    update();
    const subscription = app.onDidChange(update);
    return {
        item,
        dispose() {
            subscription.dispose();
            item.dispose();
        },
    };
}

module.exports = { createConnectionWarning };
