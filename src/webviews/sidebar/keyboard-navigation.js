// Keyboard navigation for the sidebar list, like a file explorer:
//
// - Click or arrow keys select a row; the selection survives redraws.
// - Typing letters jumps to the next row whose name starts with them ("type to find").
//   Letters typed within a second form one search ("exa"); repeating a single letter
//   ("w", "w", "w") cycles through all matches. Rows inside collapsed groups are found too,
//   and their groups are expanded.
// - Up/Down/Home/End move, Right expands or enters a group, Left collapses or goes to the parent.
// - Enter or Space activates the row, Shift+F10 or the context menu key opens its menu.
(function (sidebar) {
    'use strict';

    const TYPE_AHEAD_RESET_MS = 1000;

    /**
     * @param {object} dependencies
     * @param {HTMLElement} dependencies.list the element containing the row elements
     * @param {{ rows: object[], expanded: Set<string> }} dependencies.state
     * @param {() => boolean} dependencies.isBusy true while a menu, form or drag is active
     * @param {() => boolean} dependencies.isFiltered true while a search filter is shown
     * @param {() => void} dependencies.redraw redraw the list after expanding groups
     * @param {(row: object) => void} dependencies.activate Enter/Space on a row
     * @param {(row: object) => void} dependencies.toggle expand or collapse a group
     * @param {(event: KeyboardEvent, row: object, element: HTMLElement) => void} dependencies.openMenu
     */
    function createKeyboardNavigation({ list, state, isBusy, isFiltered, redraw, activate, toggle, openMenu }) {
        /** Path of the selected row: the keys from the top level down, joined. */
        let selectedPath = null;
        let typed = '';
        let typedAt = 0;

        const rowElements = () => [...list.querySelectorAll('.row')];
        const selectedElement = () => rowElements().find((element) => element.dataset.path === selectedPath) || null;

        /** Mark `element` as selected and optionally move keyboard focus to it. */
        function select(element, focus = true) {
            if (!element) return;
            for (const other of list.querySelectorAll('.row.selected')) other.classList.remove('selected');
            selectedPath = element.dataset.path;
            element.classList.add('selected');
            element.setAttribute('aria-selected', 'true');
            if (focus) {
                element.focus({ preventScroll: true });
                element.scrollIntoView({ block: 'nearest' });
            }
        }

        /** Re-apply the selection after the list was rebuilt. */
        function restoreSelection() {
            const hadFocus = document.activeElement === document.body || list.contains(document.activeElement);
            const element = selectedElement();
            if (element) select(element, hadFocus && document.activeElement !== element && !isBusy());
        }

        /** All rows in display order, including rows inside collapsed groups. */
        function flattenRows() {
            const result = [];
            const visit = (rows, parentPath, ancestors) => {
                for (const row of rows) {
                    const path = parentPath + '/' + row.key;
                    result.push({ row, path, ancestors });
                    visit(row.children || [], path, [...ancestors, row.key]);
                }
            };
            visit(state.rows, '', []);
            return result;
        }

        /** Texts a row can be found by: its name, plus the SSH alias, hostname or folder name. */
        function searchableNames(row) {
            const names = [row.label, row.alias, row.target?.hostname];
            if (row.type === 'folder') names.push(row.label.split('/').filter(Boolean).pop());
            return names.filter(Boolean).map((name) => String(name).toLowerCase());
        }

        function typeAhead(character) {
            const now = performance.now();
            typed = now - typedAt > TYPE_AHEAD_RESET_MS ? character : typed + character;
            typedAt = now;
            // "www" means: cycle through rows starting with "w", like Windows Explorer.
            const repeated = [...typed].every((letter) => letter === typed[0]);
            const needle = (repeated ? typed[0] : typed).toLowerCase();
            const entries = flattenRows();
            if (!entries.length) return;
            const current = entries.findIndex((entry) => entry.path === selectedPath);
            const start = current < 0 ? 0 : current + (repeated ? 1 : 0);
            for (let offset = 0; offset < entries.length; offset++) {
                const entry = entries[(start + offset) % entries.length];
                if (!searchableNames(entry.row).some((name) => name.startsWith(needle))) continue;
                reveal(entry);
                return;
            }
        }

        /** Expand the groups around `entry` if needed, then select it. */
        function reveal(entry) {
            const hidden = !isFiltered() && entry.ancestors.some((key) => !state.expanded.has(key));
            if (hidden) {
                for (const key of entry.ancestors) state.expanded.add(key);
                selectedPath = entry.path;
                redraw();
            }
            select(rowElements().find((element) => element.dataset.path === entry.path));
        }

        function move(element, direction) {
            const elements = rowElements();
            const index = elements.indexOf(element);
            if (direction === 'first') return select(elements[0]);
            if (direction === 'last') return select(elements[elements.length - 1]);
            const next = elements[index < 0 ? 0 : index + direction];
            if (next) select(next);
        }

        function parentElement(element) {
            const parentPath = element.dataset.path.slice(0, element.dataset.path.lastIndexOf('/'));
            return rowElements().find((candidate) => candidate.dataset.path === parentPath);
        }

        function isExpanded(element) {
            return element.getAttribute('aria-expanded') === 'true';
        }

        /** @returns {boolean} true when the key was handled */
        function handleKey(event) {
            if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || isBusy()) return false;
            const target = event.target;
            if (target.closest('input, textarea, select, .menu, .formbox')) return false;
            if (target !== document.body && !list.contains(target)) return false;
            const element = target.classList?.contains('row') ? target : selectedElement();
            const row = element?.rowData;

            // A space continues a name being typed ("my server"); otherwise it activates the row.
            const continuesTyping = event.key === ' ' && performance.now() - typedAt <= TYPE_AHEAD_RESET_MS;
            if (event.key.length === 1 && (event.key !== ' ' || continuesTyping)) {
                typeAhead(event.key);
                return true;
            }
            switch (event.key) {
                case 'ArrowDown': move(element, 1); return true;
                case 'ArrowUp': move(element, -1); return true;
                case 'Home': move(element, 'first'); return true;
                case 'End': move(element, 'last'); return true;
                case 'ArrowRight':
                    if (!row?.children?.length) return false;
                    if (isExpanded(element)) move(element, 1);
                    else toggle(row);
                    return true;
                case 'ArrowLeft':
                    if (!row) return false;
                    if (row.children?.length && isExpanded(element)) toggle(row);
                    else select(parentElement(element));
                    return true;
                case 'Enter':
                case ' ':
                    if (!row) return false;
                    activate(row);
                    return true;
                case 'ContextMenu':
                    if (!row) return false;
                    openMenu(event, row, element);
                    return true;
                case 'F10':
                    if (!event.shiftKey || !row) return false;
                    openMenu(event, row, element);
                    return true;
                default:
                    return false;
            }
        }

        document.addEventListener('keydown', (event) => {
            if (handleKey(event)) event.preventDefault();
        });

        return { select, restoreSelection };
    }

    sidebar.createKeyboardNavigation = createKeyboardNavigation;
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
