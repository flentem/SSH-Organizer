'use strict';
// Which actions each kind of sidebar row offers. Shared by the custom menu (sent to the
// Webview), the native context menu routing and message validation.

const ROW_ACTIONS = Object.freeze({
    host: ['openCurrent', 'open', 'openTerminal', 'copyHostname', 'copyAlias', 'copySshCommand', 'editHost', 'duplicateHost', 'addFolder', 'move', 'favorite', 'rename', 'color', 'forgetHost', 'deleteHost'],
    folder: ['openCurrent', 'open', 'openTerminal', 'copyPath', 'color', 'removeFolder'],
    group: ['addGroup', 'rename', 'color', 'deleteGroup'],
    recent: ['clearRecent'],
});

/** Row actions completed through a sidebar form; the form posts a `form` message. */
const ROW_FORM_ACTIONS = Object.freeze(['addGroup', 'rename', 'addFolder', 'move', 'color', 'editHost', 'duplicateHost']);

/** Forms opened from the toolbar, not bound to a row. */
const TOOLBAR_FORM_ACTIONS = Object.freeze(['addGroup', 'newHost']);

/** Commands the sidebar toolbar may run without a row. */
const TOOLBAR_ACTIONS = Object.freeze(['syncNow', 'configureSync', 'refresh']);

function rowSupportsAction(node, action) {
    return Boolean(node) && (ROW_ACTIONS[node.type] || []).includes(action);
}

module.exports = { ROW_ACTIONS, ROW_FORM_ACTIONS, TOOLBAR_FORM_ACTIONS, TOOLBAR_ACTIONS, rowSupportsAction };
