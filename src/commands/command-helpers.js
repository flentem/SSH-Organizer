'use strict';
// Helpers shared by the command modules.
const { groupPath } = require('../organization/grouping');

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

/** Resolves `{ id }` (null id = ungrouped) or undefined when cancelled. */
function pickGroup(vscode, app) {
    const organizer = app.store.readOrganizer();
    const items = [
        { label: 'Ungrouped', id: null },
        ...organizer.groups.map((group) => ({ label: groupPath(organizer, group), id: group.id })),
    ];
    return vscode.window.showQuickPick(items);
}

module.exports = { COMMAND_PREFIX, registerCommand, executeCommand, confirmModal, pickHost, pickGroup };
