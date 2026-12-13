'use strict';
// Helpers shared by the command modules.
const { groupPath } = require('../organization/grouping');
const { validateSnapshot } = require('../organization/snapshot');
const { addHostBlocks, enableHostBlock } = require('../ssh/config-writer');

const COMMAND_PREFIX = 'sshOrganizer.';

/**
 * Register `sshOrganizer.<name>`. Errors are shown to the user and returned as
 * `{ error }` so callers such as the settings page can display them as well.
 */
function registerCommand(vscode, context, name, handler) {
    const disposable = vscode.commands.registerCommand(COMMAND_PREFIX + name, async (...args) => {
        try {
            return await handler(...args);
        } catch (error) {
            vscode.window.showErrorMessage('SSH Organizer: ' + error.message);
            return { error: error.message };
        }
    });
    context.subscriptions.push(disposable);
}

/** Run `sshOrganizer.<name>`. */
function executeCommand(vscode, name, ...args) {
    return vscode.commands.executeCommand(COMMAND_PREFIX + name, ...args);
}

/** Ask a modal yes/no question; resolves true when `confirmLabel` was chosen. */
async function confirmModal(vscode, message, confirmLabel) {
    return (await vscode.window.showWarningMessage(message, { modal: true }, confirmLabel)) === confirmLabel;
}

/** The host of a row node, or a host chosen from a quick pick when invoked from the palette. */
async function pickHost(vscode, app, node) {
    if (node?.host) return node.host;
    return vscode.window.showQuickPick(app.allHosts(), { placeHolder: 'Choose SSH host' });
}

/**
 * Make sure a host can be used through this computer's SSH configuration. A host that only
 * arrived through sync is added as a basic Host block after one confirmation, so it can be
 * opened right away instead of requiring a separate import first.
 * @returns {Promise<boolean>} false when the user declined
 */
async function ensureLocalHost(vscode, app, alias) {
    if (app.sshConfig.hasAlias(alias)) return true;
    if (app.sshConfig.isDisabled(alias)) {
        if (!await confirmModal(vscode, alias + ' is disabled, so ssh does not see it. Enable it and continue?', 'Enable host')) return false;
        enableHostBlock(app.sshConfig.configFile(), alias);
        app.reloadSshConfig();
        app.sync.schedule();
        return true;
    }
    const synced = app.store.readRemoteTargets()[alias];
    if (!synced) return true;
    const target = validateSnapshot({ groups: [], hosts: {}, targets: { [alias]: synced } }).targets[alias];
    const address = (target.user ? target.user + '@' : '') + target.hostname + ' (port ' + (target.port || 22) + ')';
    const configFile = app.sshConfig.configFile();
    const question = alias + ' was synced from another computer and is not in ' + configFile + ' yet. '
        + 'Add it as ' + address + '? Existing contents will be backed up. Keys and jump hosts can be set afterwards with Edit.';
    if (!await confirmModal(vscode, question, 'Add host')) return false;
    app.sshConfig.reload();
    addHostBlocks(configFile, { [alias]: target }, app.sshConfig.aliases);
    app.reloadSshConfig();
    app.sync.schedule();
    return true;
}

/** Resolves `{ id }` (null id = ungrouped) or undefined when cancelled. */
function pickGroup(vscode, app) {
    const organizer = app.store.readOrganizer();
    const items = [
        { label: 'Ungrouped', id: null },
        ...organizer.groups.map((group) => ({ label: groupPath(organizer, group), id: group.id })),
    ];
    return vscode.window.showQuickPick(items);
}

module.exports = { COMMAND_PREFIX, registerCommand, executeCommand, confirmModal, pickHost, pickGroup, ensureLocalHost };
