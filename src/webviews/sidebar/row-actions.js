'use strict';
// The context menu of each kind of sidebar row, and which actions rows support.
//
// MENU_LAYOUT is the single description of the menus: the SSH Organizer menu is drawn from
// it, the settings page lists its items so users can hide them, and ROW_ACTIONS (used to
// validate every message from the Webview) is derived from it. VS Code's own menu is
// contributed in package.json; a test checks that it matches this layout.

/**
 * Sections of a menu, separated by lines. An item is `[action, label]`; a submenu is
 * `{ submenu, label, items }`. Some actions open their own submenu with live content
 * (color, tags, warning, runCommand, startForward).
 */
const MENU_LAYOUT = Object.freeze({
    host: [
        [
            ['openCurrent', 'Connect in current window'],
            ['open', 'Connect in new window'],
            ['openTerminal', 'Open in terminal'],
            ['runCommand', 'Run command'],
            ['startForward', 'Start port forward'],
            ['openLink', 'Open link'],
        ],
        [
            { submenu: 'copy', label: 'Copy', items: [['copyHostname', 'Hostname'], ['copyAlias', 'SSH alias'], ['copySshCommand', 'SSH command'], ['copyAsSshConfig', 'SSH config']] },
            ['tags', 'Tags'],
            ['color', 'Color'],
            ['icon', 'Icon'],
        ],
        [
            {
                submenu: 'edit',
                label: 'Edit',
                items: [
                    ['editHost', 'SSH connection…'],
                    ['duplicateHost', 'Duplicate…'],
                    ['rename', 'Display name…'],
                    ['notes', 'Notes and link…'],
                    ['commands', 'Saved commands…'],
                    ['forwards', 'Port forwards…'],
                    ['addFolder', 'Add remote folder…'],
                ],
            },
            { submenu: 'organize', label: 'Organize', items: [['move', 'Move to group…'], ['favorite', 'Toggle favorite']] },
        ],
        [
            ['testConnection', 'Test connection…'],
            ['setUpKey', 'Set up SSH key…'],
            ['disableHost', 'Disable host'],
            ['enableHost', 'Enable host'],
        ],
        [
            ['forgetHost', 'Reset host organization'],
            ['deleteHost', 'Delete host'],
        ],
    ],
    folder: [
        [['openCurrent', 'Connect in current window'], ['open', 'Connect in new window'], ['openTerminal', 'Open in terminal']],
        [['copyPath', 'Copy path'], ['color', 'Color']],
        [['removeFolder', 'Remove remote folder']],
    ],
    group: [
        [['addGroup', 'Create subgroup…'], ['rename', 'Rename…']],
        [['copyAsSshConfig', 'Copy as SSH config'], ['color', 'Color'], ['icon', 'Icon'], ['warning', 'Connection warning']],
        [['disableHost', 'Disable its hosts'], ['enableHost', 'Enable its hosts']],
        [['deleteGroup', 'Remove group']],
    ],
    recent: [
        [['clearRecent', 'Clear recent hosts']],
    ],
});

/** Every `[action, label]` of a menu, including those inside submenus. */
function menuItems(type) {
    return (MENU_LAYOUT[type] || []).flat().flatMap((entry) => (Array.isArray(entry) ? [entry] : entry.items));
}

/** Which actions each kind of row offers, derived from the menu layout. */
const ROW_ACTIONS = Object.freeze(Object.fromEntries(Object.keys(MENU_LAYOUT).map((type) => [type, menuItems(type).map(([action]) => action)])));

/**
 * Actions for several selected rows, per row type. The sidebar offers only the actions that
 * every selected row type supports; the extension checks this again.
 */
const BULK_ROW_ACTIONS = Object.freeze({
    host: ['open', 'openTerminal', 'runCommand', 'move', 'favorite', 'tags', 'copyAsSshConfig', 'color', 'icon', 'disableHost', 'enableHost', 'forgetHost', 'deleteHost'],
    folder: ['open', 'openTerminal', 'color', 'removeFolder'],
    group: ['copyAsSshConfig', 'color', 'deleteGroup'],
});

/** At most this many rows can be changed with one multi-selection action. */
const MAX_BULK_ROWS = 500;

/** Row actions completed through a sidebar form; the form posts a `form` message. */
const ROW_FORM_ACTIONS = Object.freeze(['addGroup', 'rename', 'addFolder', 'move', 'color', 'icon', 'editHost', 'duplicateHost', 'notes', 'warning', 'commands', 'runCommand', 'forwards', 'startForward', 'tags']);

/** Forms opened from the toolbar, not bound to a row. */
const TOOLBAR_FORM_ACTIONS = Object.freeze(['addGroup', 'newHost']);

/** Commands the sidebar toolbar may run without a row. */
const TOOLBAR_ACTIONS = Object.freeze(['syncNow', 'configureSync', 'refresh', 'manageTags', 'home']);

/**
 * Keyboard shortcuts of the list: key -> action, per row type. The sidebar shows them next
 * to the menu items and the settings page lists them. `Mod` is Ctrl, or Cmd on macOS.
 */
const SHORTCUTS = Object.freeze([
    ['Enter', 'Connect (default window)', null],
    ['Mod+Enter', 'Connect in new window', 'open'],
    ['Alt+Enter', 'Open in terminal', 'openTerminal'],
    ['Shift+Enter', 'Run a saved command', 'runCommand'],
    ['Mod+C', 'Copy the SSH command', 'copySshCommand'],
    ['F2', 'Edit the host / rename the group', 'editHost'],
    ['Mod+D', 'Add to / remove from favorites', 'favorite'],
    ['Mod+Shift+D', 'Duplicate the host', 'duplicateHost'],
    ['Delete', 'Delete the host, folder or group', 'deleteHost'],
    ['Mod+F', 'Search hosts', null],
    ['Mod+Alt+S', 'Quick Connect from anywhere (Ctrl+Cmd+S on macOS)', null],
].map(Object.freeze));

/** Menu items a user can hide in the settings: `<row type>.<action>`. */
const HIDEABLE_MENU_ITEMS = Object.freeze(Object.keys(MENU_LAYOUT).flatMap((type) => ROW_ACTIONS[type].map((action) => type + '.' + action)));

function rowSupportsAction(node, action) {
    return Boolean(node) && (ROW_ACTIONS[node.type] || []).includes(action);
}

module.exports = {
    MENU_LAYOUT,
    ROW_ACTIONS,
    BULK_ROW_ACTIONS,
    MAX_BULK_ROWS,
    ROW_FORM_ACTIONS,
    TOOLBAR_FORM_ACTIONS,
    TOOLBAR_ACTIONS,
    SHORTCUTS,
    HIDEABLE_MENU_ITEMS,
    menuItems,
    rowSupportsAction,
};
