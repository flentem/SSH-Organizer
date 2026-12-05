// Custom context menus for sidebar rows, plus the colored icon submenu.
//
// Host rows open the custom menu on right-click; Alt+right-click opens VS Code's native
// menu instead. Group and folder rows default to the native menu and use Alt for the
// custom one. Menus are always positioned inside the Webview.
(function (sidebar) {
    'use strict';

    const { createElement } = window.WebviewDom;

    const ACTION_LABELS = {
        openCurrent: 'Connect in current window',
        open: 'Connect in new window',
        openTerminal: 'Open in terminal',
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
    };

    const ACTION_ICONS = {
        openCurrent: 'connect',
        open: 'open',
        openTerminal: 'terminal',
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
    };

    /** Actions that open a form in the sidebar instead of running directly. */
    const FORM_ACTIONS = ['addGroup', 'rename', 'addFolder', 'move', 'editHost', 'duplicateHost'];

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
     * @param {{ rowActions: Record<string, string[]> }} dependencies.state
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
        function prefersCustomMenu(event, node) {
            return node.type === 'host' ? !event.altKey : event.altKey;
        }

        function showColorSubmenu(anchor, node) {
            closeSubmenu();
            submenu = createElement('div', 'menu sub');
            const choices = [...PALETTE, ['Inherit / default', null], ['Custom HEX…', 'custom']];
            for (const [name, color] of choices) {
                const button = createElement('button');
                const swatch = createElement('span', 'dot');
                if (color && color !== 'custom') swatch.style.backgroundColor = color;
                button.append(swatch, document.createTextNode(name));
                if (color === node.color) button.append(sidebar.icon('check'));
                button.onclick = (event) => {
                    event.stopPropagation();
                    close();
                    if (color === 'custom') openForm('color', node);
                    else postForm('color', node, color);
                };
                submenu.append(button);
            }
            document.body.append(submenu);
            positionSubmenu(anchor);
        }

        /** Place the submenu beside its parent item, or over the menu when neither side fits. */
        function positionSubmenu(anchor) {
            const anchorRect = anchor.getBoundingClientRect();
            const width = submenu.offsetWidth;
            const rightSide = anchorRect.right + 2;
            const leftSide = anchorRect.left - width - 2;
            const fitsRight = rightSide + width <= innerWidth;
            const fitsLeft = leftSide >= 0;

            if (!fitsRight && !fitsLeft) {
                // Too narrow for side-by-side menus: replace the main menu temporarily.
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

            let left = Math.max(0, innerWidth - submenu.offsetWidth);
            if (fitsRight) left = rightSide;
            else if (fitsLeft) left = leftSide;
            submenu.style.left = left + 'px';
            submenu.style.top = Math.max(2, Math.min(anchorRect.top, innerHeight - submenu.offsetHeight - 2)) + 'px';
        }

        function createMenuItem(action, node) {
            const button = createElement('button');
            if (action === 'deleteHost') button.classList.add('danger');
            button.append(sidebar.icon(ACTION_ICONS[action]), document.createTextNode(ACTION_LABELS[action]));

            if (action === 'color') {
                const arrow = sidebar.icon('right');
                arrow.classList.add('arrow');
                button.append(arrow);
                const openSubmenu = () => {
                    if (innerWidth >= MIN_WIDTH_FOR_HOVER_SUBMENU) showColorSubmenu(button, node);
                };
                button.onmouseenter = openSubmenu;
                button.onfocus = openSubmenu;
                button.onclick = () => showColorSubmenu(button, node);
                return button;
            }

            button.onmouseenter = closeSubmenu;
            button.onclick = () => {
                close();
                if (FORM_ACTIONS.includes(action)) openForm(action, node);
                else postAction(action, node);
            };
            return button;
        }

        /** Show the custom menu at the pointer, clamped to the Webview. */
        function showCustomMenu(event, node) {
            event.preventDefault();
            event.stopPropagation();
            close();
            const actions = state.rowActions[node.type] || [];
            if (!actions.length) return;
            menu = createElement('div', 'menu');
            for (const action of actions) menu.append(createMenuItem(action, node));
            document.body.append(menu);

            const fallback = event.target.getBoundingClientRect();
            const x = event.clientX || fallback.left;
            const y = event.clientY || fallback.top;
            menu.style.left = Math.max(2, Math.min(x, innerWidth - menu.offsetWidth - 3)) + 'px';
            menu.style.top = Math.max(2, Math.min(y, innerHeight - menu.offsetHeight - 3)) + 'px';
        }

        /**
         * Open a menu from the "more" button or keyboard. For the native menu, a synthetic
         * contextmenu event is dispatched on the row so VS Code shows its menu for that row.
         */
        function openFromButton(event, node, row) {
            event.preventDefault();
            event.stopPropagation();
            if (prefersCustomMenu(event, node)) {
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
            if (state.rowActions[node.type] && prefersCustomMenu(event, node)) showCustomMenu(event, node);
            else close();
        }

        return { close, isOpen, containsTarget, openFromButton, handleRowContextMenu };
    };
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
