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

    const ACTION_ICONS = {
        openCurrent: 'connect',
        open: 'open',
        openTerminal: 'terminal',
        openLink: 'link',
        notes: 'note',
        runCommand: 'play',
        commands: 'list',
        tags: 'tag',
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
        icon: 'auto',
        testConnection: 'pulse',
        setUpKey: 'key',
        disableHost: 'power',
        enableHost: 'power',
    };

    /** Keyboard shortcuts shown next to menu items: action -> keys (see SHORTCUTS in row-actions.js). */
    const KEY_HINTS = {
        open: 'Mod+Enter',
        openTerminal: 'Alt+Enter',
        runCommand: 'Shift+Enter',
        copySshCommand: 'Mod+C',
        editHost: 'F2',
        favorite: 'Mod+D',
        duplicateHost: 'Mod+Shift+D',
        deleteHost: 'Delete',
        removeFolder: 'Delete',
        deleteGroup: 'Delete',
    };

    /** The shortcut of an item on a row of this type, if any. */
    function keyHint(type, action) {
        if (type === 'group' && action === 'rename') return 'F2';
        if (type === 'folder' && action === 'copyPath') return 'Mod+C';
        if (type === 'folder' && !['open', 'openTerminal', 'removeFolder'].includes(action)) return undefined;
        if (type === 'group' && action !== 'deleteGroup') return undefined;
        return KEY_HINTS[action];
    }

    /**
     * The shortcut shown after a menu item. Screen readers get it from `aria-keyshortcuts`
     * on the button instead, so the item's name stays its label.
     */
    function appendKeyHint(button, keys) {
        if (!keys) return;
        const hint = createElement('span', 'key-hint', sidebar.formatKeys ? sidebar.formatKeys(keys) : keys);
        hint.setAttribute('aria-hidden', 'true');
        button.append(hint);
        button.setAttribute('aria-keyshortcuts', keys.replace('Mod', 'Control'));
    }

    /** Icons of the submenus that group actions. */
    const SUBMENU_ICONS = { copy: 'copy', edit: 'edit', organize: 'folder' };

    /** Actions that delete or reset something: shown in red. */
    const DANGER_ACTIONS = ['deleteHost', 'removeFolder', 'deleteGroup'];

    const UNDEFINED_TAG_COLOR = 'var(--vscode-descriptionForeground, #888)';

    /** Labels used when an action applies to several selected rows. */
    const BULK_LABELS = {
        open: 'Connect in new windows',
        openTerminal: 'Open in terminals',
        move: 'Move to group',
        favorite: 'Toggle favorite',
        color: 'Color',
        forgetHost: 'Reset host organization',
        deleteHost: 'Delete hosts',
        removeFolder: 'Remove remote folders',
        deleteGroup: 'Remove groups',
        copyAsSshConfig: 'Copy as SSH config',
        tags: 'Tags',
        icon: 'Icon',
        runCommand: 'Run a saved command on each…',
        disableHost: 'Disable hosts',
        enableHost: 'Enable hosts',
    };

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
                appendKeyHint(button, item.hint);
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

        /** Icons for hosts and groups; "Automatic" (hosts) or "Folder" (groups) removes the own icon. */
        function iconItems(node) {
            const isGroup = node.type === 'group';
            const reset = isGroup
                ? { label: 'Folder (default)', leading: sidebar.icon('group'), checked: !node.ownIcon, run: () => postForm('icon', node, null) }
                : { label: 'Automatic (from the name)', leading: sidebar.icon('auto'), checked: node.type !== 'bulk' && !node.ownIcon, run: () => postForm('icon', node, null) };
            const choices = (state.settings.iconChoices || []).map(([name, label, color]) => {
                const drawing = sidebar.icon(name);
                if (color) drawing.style.color = color;
                return { label, leading: drawing, checked: node.ownIcon === name, run: () => postForm('icon', node, name) };
            });
            return [reset, ...choices];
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

        const tagDefinitions = () => state.settings.tags || [];
        const tagDot = (name) => {
            const dot = createElement('span', 'dot');
            dot.style.backgroundColor = tagDefinitions().find((tag) => tag.name === name)?.color || UNDEFINED_TAG_COLOR;
            return dot;
        };

        /** Defined tags (and other tags the hosts have) to toggle, plus "Manage tags…". */
        function tagItems(target, hostRows) {
            const used = hostRows.flatMap((row) => row.tags || []);
            const names = [...new Set([...tagDefinitions().map((tag) => tag.name), ...used])];
            const items = names.map((name) => ({
                label: name,
                leading: tagDot(name),
                checked: hostRows.every((row) => (row.tags || []).includes(name)),
                run: () => postForm('tags', target, name),
            }));
            items.push({ label: names.length ? 'Manage tags…' : 'Create tags…', leading: sidebar.icon('settings'), run: () => postAction('manageTags') });
            return items;
        }

        const SORT_LABELS = [
            ['name', 'Name (A–Z)'],
            ['newest', 'Newest first'],
            ['oldest', 'Oldest first'],
            ['custom', 'Custom (drag to reorder)'],
        ];

        /** The toolbar's sort menu. @param {(sortOrder: string) => void} choose */
        function showSortMenu(anchor, current, choose) {
            close();
            menu = createElement('div', 'menu sort-menu');
            menu.append(createElement('div', 'menu-title', 'Sort hosts'));
            for (const [value, label] of SORT_LABELS) {
                const button = createElement('button');
                button.append(document.createTextNode(label));
                if (value === current) button.append(sidebar.icon('check'));
                button.onclick = (event) => {
                    event.stopPropagation();
                    close();
                    choose(value);
                };
                menu.append(button);
            }
            document.body.append(menu);
            const rect = anchor.getBoundingClientRect();
            menu.style.left = Math.max(2, Math.min(rect.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 3)) + 'px';
            menu.style.top = Math.min(rect.bottom + 2, innerHeight - menu.offsetHeight - 3) + 'px';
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

        /** Items whose submenu is built from live data (colors, tags, commands, ...). */
        const LIVE_SUBMENUS = {
            color: (node) => colorItems(node),
            icon: (node) => iconItems(node),
            warning: (node) => warningItems(node),
            tags: (node) => tagItems(node, [node]),
            runCommand: (node) => commandItems(node),
            startForward: (node) => forwardItems(node),
        };

        function runMenuAction(action, node) {
            close();
            if (FORM_ACTIONS.includes(action)) openForm(action, node);
            else postAction(action, node);
        }

        /** Hidden in the settings, or nothing to show for this row (no link, commands, ...). */
        function isShown(node, action) {
            if ((state.settings.preferences?.hiddenMenuItems || []).includes(node.type + '.' + action)) return false;
            if (action === 'openLink') return Boolean(node.link);
            if (action === 'runCommand') return Boolean(node.commands?.length);
            if (action === 'startForward') return Boolean(node.forwards?.length);
            if (action === 'disableHost') return node.type === 'group' ? (node.hostCount || 0) > (node.disabledCount || 0) : !node.disabled;
            if (action === 'enableHost') return node.type === 'group' ? (node.disabledCount || 0) > 0 : Boolean(node.disabled);
            if (action === 'testConnection' || action === 'setUpKey') return !node.disabled;
            return true;
        }

        /** A menu entry from the layout: `[action, label]` or `{ submenu, label, items }`; null when hidden. */
        function createMenuEntry(entry, node) {
            if (!Array.isArray(entry)) {
                const items = entry.items.filter(([action]) => isShown(node, action));
                if (!items.length) return null;
                return createSubmenuItem(entry.label, SUBMENU_ICONS[entry.submenu] || 'more', () => items.map(([action, label]) => ({
                    label,
                    leading: sidebar.icon(ACTION_ICONS[action]),
                    hint: keyHint(node.type, action),
                    run: () => runMenuAction(action, node),
                })));
            }
            const [action, label] = entry;
            if (!isShown(node, action)) return null;
            if (LIVE_SUBMENUS[action]) return createSubmenuItem(label, ACTION_ICONS[action], () => LIVE_SUBMENUS[action](node));
            const button = createElement('button');
            if (DANGER_ACTIONS.includes(action)) button.classList.add('danger');
            button.append(sidebar.icon(ACTION_ICONS[action]), document.createTextNode(label));
            appendKeyHint(button, keyHint(node.type, action));
            button.onmouseenter = closeSubmenu;
            button.onclick = () => runMenuAction(action, node);
            return button;
        }

        /** Append sections to the open menu, with a line between non-empty sections. */
        function appendSections(sections) {
            for (const entries of sections.filter((section) => section.length)) {
                if (menu.childElementCount && !menu.lastElementChild.classList.contains('menu-title')) menu.append(createElement('div', 'menu-separator'));
                menu.append(...entries);
            }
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
            const entries = actions.map((action) => {
                if (action === 'color') return createSubmenuItem(BULK_LABELS.color, ACTION_ICONS.color, () => colorItems(selection));
                if (action === 'icon') return createSubmenuItem(BULK_LABELS.icon, ACTION_ICONS.icon, () => iconItems(selection));
                if (action === 'tags') return createSubmenuItem(BULK_LABELS.tags, ACTION_ICONS.tags, () => tagItems(selection, rows));
                const button = createElement('button');
                if (DANGER_ACTIONS.includes(action)) button.classList.add('danger');
                button.append(sidebar.icon(ACTION_ICONS[action]), document.createTextNode(BULK_LABELS[action]));
                button.onmouseenter = closeSubmenu;
                button.onclick = () => {
                    close();
                    if (action === 'move') openForm(action, selection);
                    else postForm(action, selection, null);
                };
                return button;
            });
            const destructive = ['forgetHost', ...DANGER_ACTIONS];
            appendSections([
                entries.filter((_, index) => !destructive.includes(actions[index])),
                entries.filter((_, index) => destructive.includes(actions[index])),
            ]);
            placeMenu(event);
        }

        /** Show the custom menu at the pointer, clamped to the Webview. */
        function showCustomMenu(event, node) {
            event.preventDefault();
            event.stopPropagation();
            close();
            const layout = state.settings.menuLayout?.[node.type] || [];
            const sections = layout.map((section) => section.map((entry) => createMenuEntry(entry, node)).filter(Boolean));
            if (!sections.some((section) => section.length)) return;
            menu = createElement('div', 'menu');
            appendSections(sections);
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

        return { close, isOpen, containsTarget, openFromButton, handleRowContextMenu, showBulkMenu, showSortMenu };
    };
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
