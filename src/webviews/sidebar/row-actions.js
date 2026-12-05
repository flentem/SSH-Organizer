'use strict';
// Which actions each kind of sidebar row offers. Shared by the custom menu (sent to the
// Webview), the native context menu routing and message validation.

const ROW_ACTIONS = Object.freeze({
    host: ['openCurrent', 'open', 'openTerminal', 'copyHostname', 'copyAlias', 'copySshCommand', 'copyAsSshConfig', 'openLink', 'runCommand', 'startForward', 'editHost', 'duplicateHost', 'notes', 'commands', 'forwards', 'addFolder', 'move', 'favorite', 'rename', 'color', 'forgetHost', 'deleteHost'],
    folder: ['openCurrent', 'open', 'openTerminal', 'copyPath', 'color', 'removeFolder'],
    group: ['addGroup', 'rename', 'copyAsSshConfig', 'color', 'warning', 'deleteGroup'],
    recent: ['clearRecent'],
});

/**
 * Actions for several selected rows, per row type. The sidebar offers only the actions that
 * every selected row type supports; the extension checks this again.
 */
const BULK_ROW_ACTIONS = Object.freeze({
    host: ['open', 'openTerminal', 'move', 'favorite', 'addTags', 'removeTags', 'copyAsSshConfig', 'color', 'forgetHost', 'deleteHost'],
    folder: ['open', 'openTerminal', 'color', 'removeFolder'],
    group: ['copyAsSshConfig', 'color', 'deleteGroup'],
});

/** At most this many rows can be changed with one multi-selection action. */
const MAX_BULK_ROWS = 500;

/** Row actions completed through a sidebar form; the form posts a `form` message. */
const ROW_FORM_ACTIONS = Object.freeze(['addGroup', 'rename', 'addFolder', 'move', 'color', 'editHost', 'duplicateHost', 'notes', 'warning', 'commands', 'runCommand', 'forwards', 'startForward']);

/** Forms opened from the toolbar, not bound to a row. */
const TOOLBAR_FORM_ACTIONS = Object.freeze(['addGroup', 'newHost']);

/** Commands the sidebar toolbar may run without a row. */
const TOOLBAR_ACTIONS = Object.freeze(['syncNow', 'configureSync', 'refresh']);

function rowSupportsAction(node, action) {
    return Boolean(node) && (ROW_ACTIONS[node.type] || []).includes(action);
}

module.exports = { ROW_ACTIONS, BULK_ROW_ACTIONS, MAX_BULK_ROWS, ROW_FORM_ACTIONS, TOOLBAR_FORM_ACTIONS, TOOLBAR_ACTIONS, rowSupportsAction };
