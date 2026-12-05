// Context menus for sidebar rows.
//
// Right-click opens VS Code's native menu by default (contributed in package.json, it can
// extend beyond the sidebar). With the "SSH Organizer menu" preference, right-click opens
// this custom menu instead (icons, checkmarks, a red Delete; drawn inside the Webview).
// Alt+right-click always opens the other one. A multi-selection always uses the custom
// menu, because VS Code's menu only knows the row that was clicked.
(function (sidebar) {
    'use strict';

    const { createElement } = window.WebviewDom;

    const ACTION_LABELS = {
        openCurrent: 'Connect in current window',
        open: 'Connect in new window',
        openTerminal: 'Open in terminal',
        openLink: 'Open link',
        notes: 'Notes, tags and link',
        runCommand: 'Run command',
        commands: 'Saved commands',
        startForward: 'Start port forward',
        forwards: 'Port forwards',
        warning: 'Connection warning',
        editHost: 'Edit SSH connection',
        duplicateHost: 'Duplicate connection',
        addFolder: 'Add remote folder',
        move: 'Move to group',
        favorite: 'Toggle favorite',
        rename: 'Rename display name',
        color: 'Change icon color',
        forgetHost: 'Reset host organization',
        deleteHost: 'Delete host',
        removeFolder: 'Remove remote folder',
        addGroup: 'Create subgroup',
        deleteGroup: 'Remove group',
        clearRecent: 'Clear recent hosts',
        copyHostname: 'Hostname',
        copyAlias: 'SSH alias',
        copySshCommand: 'SSH command',
        copyPath: 'Copy path',
        copyAsSshConfig: 'Copy as SSH config',
    };

    const ACTION_ICONS = {
        openCurrent: 'connect',
        open: 'open',
        openTerminal: 'terminal',
        openLink: 'link',
        notes: 'note',
        runCommand: 'play',
        commands: 'list',
        startForward: 'plug',
        forwards: 'plug',
        warning: 'warning',
        editHost: 'edit',
        duplicateHost: 'copy',
        addFolder: 'add',
        move: 'folder',
        favorite: 'favorites',
        rename: 'edit',
        color: 'palette',
        forgetHost: 'refresh',
        deleteHost: 'trash',
        removeFolder: 'trash',
        addGroup: 'add',
        deleteGroup: 'trash',
        clearRecent: 'trash',
        copyHostname: 'copy',
        copyAlias: 'copy',
        copySshCommand: 'terminal',
        copyPath: 'copy',
        copyAsSshConfig: 'copy',
        addTags: 'tag',
        removeTags: 'tag',
    };

    /** Labels used when an action applies to several selected rows. */
    const BULK_LABELS = {
        open: 'Connect in new windows',
        openTerminal: 'Open in terminals',
        move: 'Move to group',
        favorite: 'Toggle favorite',
        color: 'Change icon color',
        forgetHost: 'Reset host organization',
        deleteHost: 'Delete hosts',
        removeFolder: 'Remove remote folders',
        deleteGroup: 'Remove groups',
        copyAsSshConfig: 'Copy as SSH config',
        addTags: 'Add tags',
        removeTags: 'Remove tags',
    };

    /** Copy actions are grouped in a "Copy" submenu when a row has more than one. */
    const COPY_ACTIONS = ['copyHostname', 'copyAlias', 'copySshCommand', 'copyAsSshConfig', 'copyPath'];
    /** Shorter labels inside the Copy submenu. */
    const COPY_SUBMENU_LABELS = { copyAsSshConfig: 'SSH config' };

    /** Actions that open a form in the sidebar instead of running directly. */
    const FORM_ACTIONS = ['addGroup', 'rename', 'addFolder', 'move', 'editHost', 'duplicateHost', 'notes', 'commands', 'forwards'];

    const PALETTE = [
        ['Blue', '#60a5fa'],
        ['Green', '#4ade80'],
        ['Yellow', '#facc15'],
        ['Orange', '#fb923c'],
        ['Red', '#f87171'],
        ['Purple', '#c084fc'],
        ['Pink', '#f472b6'],
        ['Cyan', '#22d3ee'],
        ['Gray', '#94a3b8'],
    ];

    /** Below this width the color submenu opens only on click, not on hover. */
    const MIN_WIDTH_FOR_HOVER_SUBMENU = 360;

    /**
     * @param {object} dependencies
     * @param {{ rowActions: Record<string, string[]>, bulkActions: Record<string, string[]>, settings: object }} dependencies.state
     * @param {(action: string, node?: object) => void} dependencies.openForm
     * @param {(action: string, node?: object) => void} dependencies.postAction
     * @param {(action: string, node: object, value: unknown) => void} dependencies.postForm
     */
    sidebar.createContextMenus = function createContextMenus({ state, openForm, postAction, postForm }) {
        let menu = null;
        let submenu = null;

        function closeSubmenu() {
            submenu?.remove();
            submenu = null;
        }

        function close() {
            closeSubmenu();
            menu?.remove();
            menu = null;
        }

        function containsTarget(target) {
            return Boolean(menu?.contains(target) || submenu?.contains(target));
        }

        function isOpen() {
            return Boolean(menu);
        }

        /** True when the custom menu should be used for this event (see header comment). */
        function prefersCustomMenu(event) {
            const customByDefault = state.settings?.preferences?.contextMenu === 'custom';
            return customByDefault ? !event.altKey : event.altKey;
        }

        /**
         * Show a submenu next to `anchor`.
         * @param {HTMLElement} anchor
         * @param {{ label: string, leading: Element, checked?: boolean, run: () => void }[]} items
         */
        function showSubmenu(anchor, items) {
            closeSubmenu();
            submenu = createElement('div', 'menu sub');
            for (const item of items) {
                const button = createElement('button');
                button.append(item.leading, document.createTextNode(item.label));
                if (item.checked) button.append(sidebar.icon('check'));
                button.onclick = (event) => {
                    event.stopPropagation();
                    close();
                    item.run();
                };
                submenu.append(button);
            }
            document.body.append(submenu);
            positionSubmenu(anchor);
        }

        function colorItems(node) {
            const choices = [...PALETTE, ['Inherit / default', null], ['Custom HEX…', 'custom']];
            return choices.map(([name, color]) => {
                const swatch = createElement('span', 'dot');
                if (color && color !== 'custom') swatch.style.backgroundColor = color;
                return {
                    label: name,
                    leading: swatch,
                    checked: color === node.color,
                    run: () => (color === 'custom' ? openForm('color', node) : postForm('color', node, color)),
                };
            });
        }

        /** Warning levels for groups; windows connected to their hosts show a banner. */
        function warningItems(node) {
            const levels = [['None', null, ''], ['Caution (yellow)', 'caution', 'var(--vscode-charts-yellow, #facc15)'], ['Danger (red)', 'danger', 'var(--vscode-charts-red, #f87171)']];
            return levels.map(([label, level, color]) => {
                const icon = sidebar.icon('warning');
                if (color) icon.style.color = color;
                else icon.style.opacity = '0.4';
                return { label, leading: icon, checked: (node.warning || null) === level, run: () => postForm('warning', node, level) };
            });
        }

        /** The host's saved commands; choosing one runs it in a terminal. */
        function commandItems(node) {
            return (node.commands || []).map((entry, index) => ({
                label: entry.name,
                leading: sidebar.icon('play'),
                run: () => postForm('runCommand', node, index),
            }));
        }

        /** The host's saved port forwards; choosing one starts it in a terminal. */
        function forwardItems(node) {
            return (node.forwards || []).map((entry, index) => ({
                label: entry.name + ' (' + entry.localPort + ')',
                leading: sidebar.icon('plug'),
                run: () => postForm('startForward', node, index),
            }));
        }

        function copyItems(node, actions) {
            return actions.map((action) => ({
                label: COPY_SUBMENU_LABELS[action] || ACTION_LABELS[action],
                leading: sidebar.icon(ACTION_ICONS[action]),
                run: () => postAction(action, node),
            }));
        }

        /**
         * Place the submenu beside its parent item. When neither side has room, it opens
         * just below the item (or above it near the bottom), over the main menu, so the item
         * stays visible and the pointer moves straight into it. Only in very narrow sidebars
         * (where submenus open on click) does it replace the main menu.
         */
        function positionSubmenu(anchor) {
            const anchorRect = anchor.getBoundingClientRect();
            const width = submenu.offsetWidth;
            const rightSide = anchorRect.right + 2;
            const leftSide = anchorRect.left - width - 2;
            const fitsRight = rightSide + width <= innerWidth;
            const fitsLeft = leftSide >= 0;

            if (!fitsRight && !fitsLeft && innerWidth < MIN_WIDTH_FOR_HOVER_SUBMENU) {
                // Too narrow for two menus: replace the main menu temporarily.
                const back = createElement('button');
                back.append(sidebar.icon('back'), document.createTextNode('Back to actions'));
                back.onclick = (event) => {
                    event.stopPropagation();
                    closeSubmenu();
                    menu.style.visibility = 'visible';
                };
                submenu.prepend(back);
                menu.style.visibility = 'hidden';
            }

            const height = submenu.offsetHeight;
            let left;
            let top = Math.max(2, Math.min(anchorRect.top, innerHeight - height - 2));
            if (menu.style.visibility === 'hidden') {
                left = Math.max(0, innerWidth - width);
            } else if (fitsRight) {
                left = rightSide;
            } else if (fitsLeft) {
                left = leftSide;
            } else {
                // Below the item, indented past its icon; above it when there is no room below.
                left = Math.max(2, Math.min(anchorRect.left + 24, innerWidth - width - 2));
                top = anchorRect.bottom + height + 2 <= innerHeight ? anchorRect.bottom + 1 : Math.max(2, anchorRect.top - height - 1);
                submenu.classList.add('stacked');
            }
            submenu.style.left = left + 'px';
            submenu.style.top = top + 'px';
        }

        /** A menu item that opens a submenu with `items()` on hover, focus or click. */
        function createSubmenuItem(label, iconName, items) {
            const button = createElement('button');
            button.append(sidebar.icon(iconName), document.createTextNode(label));
            const arrow = sidebar.icon('right');
            arrow.classList.add('arrow');
            button.append(arrow);
            const openOnHover = () => {
                if (innerWidth >= MIN_WIDTH_FOR_HOVER_SUBMENU) showSubmenu(button, items());
            };
            button.onmouseenter = openOnHover;
            button.onfocus = openOnHover;
            button.onclick = () => showSubmenu(button, items());
            return button;
        }

        function createMenuItem(action, node) {
            if (action === 'color') return createSubmenuItem(ACTION_LABELS.color, ACTION_ICONS.color, () => colorItems(node));
            if (action === 'warning') return createSubmenuItem(ACTION_LABELS.warning, ACTION_ICONS.warning, () => warningItems(node));
            if (action === 'runCommand') return createSubmenuItem(ACTION_LABELS.runCommand, ACTION_ICONS.runCommand, () => commandItems(node));
            if (action === 'startForward') return createSubmenuItem(ACTION_LABELS.startForward, ACTION_ICONS.startForward, () => forwardItems(node));
            const button = createElement('button');
            if (action === 'deleteHost') button.classList.add('danger');
            button.append(sidebar.icon(ACTION_ICONS[action]), document.createTextNode(ACTION_LABELS[action]));

            button.onmouseenter = closeSubmenu;
            button.onclick = () => {
                close();
                if (FORM_ACTIONS.includes(action)) openForm(action, node);
                else postAction(action, node);
            };
            return button;
        }

        /** Place the open menu at the pointer (or the event's element), clamped to the Webview. */
        function placeMenu(event) {
            document.body.append(menu);
            const fallback = event.target.getBoundingClientRect();
            const x = event.clientX || fallback.left;
            const y = event.clientY || fallback.top;
            menu.style.left = Math.max(2, Math.min(x, innerWidth - menu.offsetWidth - 3)) + 'px';
            menu.style.top = Math.max(2, Math.min(y, innerHeight - menu.offsetHeight - 3)) + 'px';
        }

        /** Actions offered for a multi-selection: those every selected row type supports. */
        function bulkActionsFor(rows) {
            const lists = [...new Set(rows.map((row) => row.type))].map((type) => state.bulkActions[type] || []);
            return lists[0].filter((action) => lists.every((list) => list.includes(action)));
        }

        /** The menu for several selected rows. */
        function showBulkMenu(event, rows) {
            event.preventDefault();
            event.stopPropagation();
            close();
            const selection = { type: 'bulk', ids: rows.map((row) => row.id), label: rows.length + ' selected' };
            menu = createElement('div', 'menu');
            menu.append(createElement('div', 'menu-title', selection.label));
            const actions = bulkActionsFor(rows);
            if (!actions.length) menu.append(createElement('div', 'menu-empty', 'No action applies to all selected items'));
            for (const action of actions) {
                if (action === 'color') {
                    menu.append(createSubmenuItem(BULK_LABELS.color, ACTION_ICONS.color, () => colorItems(selection)));
                    continue;
                }
                const button = createElement('button');
                if (action === 'deleteHost') button.classList.add('danger');
                button.append(sidebar.icon(ACTION_ICONS[action]), document.createTextNode(BULK_LABELS[action]));
                button.onmouseenter = closeSubmenu;
                button.onclick = () => {
                    close();
                    if (['move', 'addTags', 'removeTags'].includes(action)) openForm(action, selection);
                    else postForm(action, selection, null);
                };
                menu.append(button);
            }
            placeMenu(event);
        }

        /** Show the custom menu at the pointer, clamped to the Webview. */
        function showCustomMenu(event, node) {
            event.preventDefault();
            event.stopPropagation();
            close();
            // "Open link", "Run command" and "Start port forward" only appear when there is something to open, run or start.
            const actions = (state.rowActions[node.type] || [])
                .filter((action) => (action !== 'openLink' || node.link)
                    && (action !== 'runCommand' || node.commands?.length)
                    && (action !== 'startForward' || node.forwards?.length));
            if (!actions.length) return;
            menu = createElement('div', 'menu');
            const copyActions = actions.filter((action) => COPY_ACTIONS.includes(action));
            for (const action of actions) {
                if (copyActions.length > 1 && COPY_ACTIONS.includes(action)) {
                    if (action === copyActions[0]) menu.append(createSubmenuItem('Copy', 'copy', () => copyItems(node, copyActions)));
                    continue;
                }
                menu.append(createMenuItem(action, node));
            }
            placeMenu(event);
        }

        /**
         * Open a menu from the "more" button or keyboard. For the native menu, a synthetic
         * contextmenu event is dispatched on the row so VS Code shows its menu for that row.
         */
        function openFromButton(event, node, row) {
            event.preventDefault();
            event.stopPropagation();
            if (prefersCustomMenu(event)) {
                showCustomMenu(event, node);
                return;
            }
            close();
            const rowRect = row.getBoundingClientRect();
            const target = event.target instanceof Element && row.contains(event.target) ? event.target : row;
            target.dispatchEvent(new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: event.clientX || rowRect.left + 12,
                clientY: event.clientY || rowRect.top + rowRect.height / 2,
                button: 2,
                altKey: event.altKey,
            }));
        }

        /** Right-click handler for rows. Lets the event through when the native menu is wanted. */
        function handleRowContextMenu(event, node) {
            if (state.rowActions[node.type] && prefersCustomMenu(event)) showCustomMenu(event, node);
            else close();
        }

        return { close, isOpen, containsTarget, openFromButton, handleRowContextMenu, showBulkMenu };
    };
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
