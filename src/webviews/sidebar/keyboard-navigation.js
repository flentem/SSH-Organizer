// Selection and keyboard navigation for the sidebar list, like a file explorer:
//
// - Click selects a row; Ctrl/Cmd+click adds or removes rows; Shift+click selects a range.
//   Ctrl/Cmd+A selects every visible row; Escape returns to a single row.
// - Typing letters jumps to the next row whose name starts with them ("type to find").
//   Letters typed within a second form one search ("exa"); repeating a single letter
//   ("w", "w", "w") cycles through all matches. Rows inside collapsed groups are found too,
//   and their groups are expanded.
// - Up/Down/Home/End move (with Shift: extend the selection), Right expands or enters a
//   group, Left collapses or goes to the parent.
// - Enter or Space activates the row, Shift+F10 or the context menu key opens its menu.
//
// Rows are identified by their path: the keys from the top level down. The same host can be
// shown twice (in Favorites and in its group), and each occurrence is selected separately.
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
        /** The row with keyboard focus; also the end point of Shift selections. */
        let focusedPath = null;
        /** Where a Shift selection starts. */
        let anchorPath = null;
        /** Paths of all selected rows. */
        let selectedPaths = new Set();
        let typed = '';
        let typedAt = 0;

        const rowElements = () => [...list.querySelectorAll('.row')];
        const elementAt = (path) => rowElements().find((element) => element.dataset.path === path) || null;

        /** Show the selection on the row elements. */
        function paint() {
            for (const element of rowElements()) {
                const selected = selectedPaths.has(element.dataset.path);
                element.classList.toggle('selected', selected);
                element.setAttribute('aria-selected', String(selected));
            }
            list.classList.toggle('multi-select', selectedPaths.size > 1);
        }

        function focusRow(element) {
            focusedPath = element.dataset.path;
            element.focus({ preventScroll: true });
            element.scrollIntoView({ block: 'nearest' });
        }

        /** Select only `element`. */
        function select(element, focus = true) {
            if (!element) return;
            selectedPaths = new Set([element.dataset.path]);
            anchorPath = element.dataset.path;
            focusedPath = element.dataset.path;
            paint();
            if (focus) focusRow(element);
        }

        /** Add or remove `element` (Ctrl/Cmd+click). */
        function toggleInSelection(element) {
            const path = element.dataset.path;
            if (selectedPaths.has(path) && selectedPaths.size > 1) selectedPaths.delete(path);
            else selectedPaths.add(path);
            anchorPath = path;
            paint();
            focusRow(element);
        }

        /** Select every visible row from the anchor to `element` (Shift+click, Shift+arrows). */
        function selectRange(element) {
            const elements = rowElements();
            const from = elements.findIndex((candidate) => candidate.dataset.path === anchorPath);
            const to = elements.indexOf(element);
            if (from < 0 || to < 0) return select(element);
            const [start, end] = from < to ? [from, to] : [to, from];
            selectedPaths = new Set(elements.slice(start, end + 1).map((candidate) => candidate.dataset.path));
            paint();
            focusRow(element);
        }

        /** Handle a click with modifier keys. @returns {boolean} true when handled */
        function handleModifiedClick(event, element) {
            if (event.shiftKey) {
                selectRange(element);
                return true;
            }
            if (event.ctrlKey || event.metaKey) {
                toggleInSelection(element);
                return true;
            }
            return false;
        }

        /** The selected row data, in display order, without duplicates of the same row id. */
        function selectedRows() {
            const seen = new Set();
            const rows = [];
            for (const element of rowElements()) {
                if (!selectedPaths.has(element.dataset.path) || seen.has(element.rowData.id)) continue;
                seen.add(element.rowData.id);
                rows.push(element.rowData);
            }
            return rows;
        }

        function isSelected(element) {
            return selectedPaths.has(element.dataset.path);
        }

        /** Re-apply the selection after the list was rebuilt; rows that disappeared are dropped. */
        function restoreSelection() {
            const present = new Set(rowElements().map((element) => element.dataset.path));
            selectedPaths = new Set([...selectedPaths].filter((path) => present.has(path)));
            paint();
            const hadFocus = document.activeElement === document.body || list.contains(document.activeElement);
            const focused = elementAt(focusedPath);
            if (focused && hadFocus && document.activeElement !== focused && !isBusy()) focused.focus({ preventScroll: true });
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
            const current = entries.findIndex((entry) => entry.path === focusedPath);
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
                selectedPaths = new Set([entry.path]);
                focusedPath = entry.path;
                redraw();
            }
            select(elementAt(entry.path));
        }

        function move(element, direction, extend) {
            const elements = rowElements();
            const index = elements.indexOf(element);
            let next;
            if (direction === 'first') next = elements[0];
            else if (direction === 'last') next = elements[elements.length - 1];
            else next = elements[index < 0 ? 0 : index + direction];
            if (!next) return;
            if (extend) selectRange(next);
            else select(next);
        }

        function parentElement(element) {
            const parentPath = element.dataset.path.slice(0, element.dataset.path.lastIndexOf('/'));
            return elementAt(parentPath);
        }

        function isExpanded(element) {
            return element.getAttribute('aria-expanded') === 'true';
        }

        /** @returns {boolean} true when the key was handled */
        function handleKey(event) {
            if (event.defaultPrevented || event.altKey || isBusy()) return false;
            const target = event.target;
            if (target.closest('input, textarea, select, .menu, .formbox')) return false;
            if (target !== document.body && !list.contains(target)) return false;
            const element = target.classList?.contains('row') ? target : elementAt(focusedPath);
            const row = element?.rowData;

            if (event.ctrlKey || event.metaKey) {
                if (event.key.toLowerCase() !== 'a') return false;
                selectedPaths = new Set(rowElements().map((candidate) => candidate.dataset.path));
                paint();
                return true;
            }

            // A space continues a name being typed ("my server"); otherwise it activates the row.
            const continuesTyping = event.key === ' ' && performance.now() - typedAt <= TYPE_AHEAD_RESET_MS;
            if (event.key.length === 1 && (event.key !== ' ' || continuesTyping)) {
                typeAhead(event.key);
                return true;
            }
            switch (event.key) {
                case 'ArrowDown': move(element, 1, event.shiftKey); return true;
                case 'ArrowUp': move(element, -1, event.shiftKey); return true;
                case 'Home': move(element, 'first', event.shiftKey); return true;
                case 'End': move(element, 'last', event.shiftKey); return true;
                case 'Escape':
                    if (selectedPaths.size < 2 || !element) return false;
                    select(element);
                    return true;
                case 'ArrowRight':
                    if (!row?.children?.length) return false;
                    if (isExpanded(element)) move(element, 1, false);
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

        return { select, handleModifiedClick, selectedRows, isSelected, restoreSelection };
    }

    sidebar.createKeyboardNavigation = createKeyboardNavigation;
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
