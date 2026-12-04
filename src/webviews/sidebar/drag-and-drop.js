// Drag and drop of hosts in the sidebar.
//
// Design rules (refined through daily use; keep them):
// - The horizontal pointer position picks the nesting level: a 14px root gutter at the
//   left edge, then a 12px band per ancestor group. An indentation guide shows the level.
// - Hosts are only grouped together through the explicit folder-plus icon on a host row.
//   Hovering, even for a long time, never groups anything (no hover timers).
// - Nothing changes the size or position of rows while dragging.
// - A compact one-line tooltip states the exact outcome and stays inside the Webview.
(function (sidebar) {
    'use strict';

    const ROOT_GUTTER = 14;
    const LEVEL_WIDTH = 12;
    const ROW_BASE_INDENT = 2;
    const TOOLTIP_MARGIN = 4;
    const TOOLTIP_GAP = 10;
    const TOOLTIP_OFFSET_Y = 18;
    const DROP_CLASSES = ['drop-group', 'drop-join', 'drop-insert', 'drop-bottom', 'drop-root'];

    /**
     * @param {object} dependencies
     * @param {{ settings: object }} dependencies.state
     * @param {HTMLElement} dependencies.list the list container
     * @param {HTMLElement} dependencies.tooltip
     * @param {(message: object) => void} dependencies.postMessage
     * @param {() => void} dependencies.onDragFinished called after every drag, e.g. to redraw
     */
    sidebar.createDragAndDrop = function createDragAndDrop({ state, list, tooltip, postMessage, onDragFinished }) {
        /** Row id of the host being dragged, or null. */
        let draggedId = null;
        /** Row data of the host being dragged. */
        let draggedRow = null;
        let hoveredRow = null;

        const groups = () => state.settings.groups || [];
        const sourceGroupId = () => draggedRow?.groupId || null;

        /** Group ids from the top level down to `groupId`, based on the real hierarchy. */
        function groupChain(groupId) {
            const chain = [];
            const seen = new Set();
            let id = groupId;
            while (id && !seen.has(id)) {
                seen.add(id);
                chain.unshift(id);
                id = groups().find((group) => group.id === id)?.parent || null;
            }
            return chain;
        }

        function groupName(groupId) {
            return groups().find((group) => group.id === groupId)?.name || 'group';
        }

        /** Can the dragged host be grouped with `row` through the folder-plus icon? */
        function canGroupWith(row) {
            return row.type === 'host'
                && row.id !== draggedId
                && state.settings.drag?.grouping !== false
                && (!row.groupId || row.groupId !== sourceGroupId());
        }

        function describeDestination(groupId) {
            if (sourceGroupId() === groupId) return groupId ? 'Already in ' + groupName(groupId) : 'Already ungrouped';
            return groupId ? 'Move into ' + groupName(groupId) : 'Ungroup — move to main list';
        }

        function clearHover() {
            if (hoveredRow) {
                hoveredRow.classList.remove(...DROP_CLASSES);
                hoveredRow.querySelector('.group-drop-icon')?.classList.remove('active');
            }
            hoveredRow = null;
            tooltip.hidden = true;
            list.classList.remove('drop-root');
        }

        function finishDrag() {
            clearHover();
            draggedId = null;
            draggedRow = null;
            document.body.classList.remove('dragging');
            for (const row of list.querySelectorAll('.group-eligible')) row.classList.remove('group-eligible');
            onDragFinished();
        }

        /** Position the tooltip near the pointer, flipping sides so it stays fully visible. */
        function showTooltip(event, text, kind) {
            if (state.settings.preferences?.showTooltips === false) {
                tooltip.hidden = true;
                return;
            }
            tooltip.textContent = text;
            tooltip.className = 'drag-tip ' + kind;
            tooltip.hidden = false;

            const viewportWidth = document.documentElement.clientWidth;
            const viewportHeight = document.documentElement.clientHeight;
            tooltip.style.maxWidth = Math.max(1, viewportWidth - 2 * TOOLTIP_MARGIN) + 'px';
            const width = tooltip.offsetWidth;
            const height = tooltip.offsetHeight;

            const preferredX = event.clientX + TOOLTIP_GAP + width <= viewportWidth - TOOLTIP_MARGIN
                ? event.clientX + TOOLTIP_GAP
                : event.clientX - TOOLTIP_GAP - width;
            const preferredY = event.clientY + TOOLTIP_OFFSET_Y + height > viewportHeight - TOOLTIP_MARGIN
                ? event.clientY - height - TOOLTIP_GAP
                : event.clientY + TOOLTIP_OFFSET_Y;
            tooltip.style.left = Math.max(TOOLTIP_MARGIN, Math.min(preferredX, viewportWidth - width - TOOLTIP_MARGIN)) + 'px';
            tooltip.style.top = Math.max(TOOLTIP_MARGIN, Math.min(preferredY, viewportHeight - height - TOOLTIP_MARGIN)) + 'px';
        }

        /**
         * Work out what dropping at the pointer position would do.
         * @returns {{ kind: 'create'|'join'|'move'|'nochange', groupId: string|null, level: number, text: string, bottom?: boolean }}
         */
        function resolveDropZone(event, element, row, depth) {
            const rect = element.getBoundingClientRect();
            const x = event.clientX - rect.left;
            const rowGroup = row.groupId || null;

            if (canGroupWith(row) && event.target.closest?.('.group-drop-icon')) {
                return {
                    kind: 'create',
                    groupId: rowGroup,
                    level: depth,
                    text: rowGroup ? 'Create subgroup in ' + groupName(rowGroup) : 'Create unnamed group',
                };
            }

            // Favorites and search results are flat, so some ancestors may not be visible
            // as indentation. Only the visible levels get a horizontal band.
            const chain = groupChain(rowGroup);
            const visibleLevels = Math.min(chain.length, depth + (row.type === 'group' ? 1 : 0));
            const hiddenLevels = chain.length - visibleLevels;
            let groupId = rowGroup;
            if (x < ROOT_GUTTER) {
                groupId = null;
            } else if (visibleLevels && x < ROOT_GUTTER + LEVEL_WIDTH * (visibleLevels - 1)) {
                groupId = chain[hiddenLevels + Math.floor((x - ROOT_GUTTER) / LEVEL_WIDTH)] || null;
            }

            let kind = 'move';
            if (groupId === sourceGroupId()) kind = 'nochange';
            else if (row.type === 'group' && groupId === rowGroup) kind = 'join';

            return {
                kind,
                groupId,
                level: groupId ? Math.max(1, groupChain(groupId).length) : 0,
                text: describeDestination(groupId),
                bottom: event.clientY > rect.top + rect.height / 2,
            };
        }

        function paintDropZone(element, zone, event) {
            if (hoveredRow !== element) {
                clearHover();
                hoveredRow = element;
            }
            element.classList.remove(...DROP_CLASSES);
            element.querySelector('.group-drop-icon')?.classList.toggle('active', zone.kind === 'create');
            if (zone.kind === 'create') {
                element.classList.add('drop-group');
            } else if (zone.kind === 'join') {
                element.classList.add('drop-join');
            } else if (zone.kind === 'move') {
                const indent = Math.min(element.clientWidth - 8, ROW_BASE_INDENT + LEVEL_WIDTH * zone.level);
                element.style.setProperty('--drop-indent', indent + 'px');
                element.classList.add('drop-insert');
                if (zone.bottom) element.classList.add('drop-bottom');
            }
            let tooltipKind = 'move';
            if (zone.kind === 'create') tooltipKind = 'grouping';
            else if (zone.kind === 'nochange') tooltipKind = 'nochange';
            showTooltip(event, zone.text, tooltipKind);
        }

        function postMove(destinationGroup) {
            postMessage({ type: 'move', host: draggedId, target: null, destinationGroup });
        }

        /** Make a host row draggable. */
        function attachDragSource(element, row) {
            element.draggable = true;
            element.ondragstart = (event) => {
                draggedId = row.id;
                draggedRow = row;
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', 'ssh-organizer');
                // Mark grouping targets after the browser captured the drag image.
                setTimeout(() => {
                    if (!draggedId) return;
                    for (const hostElement of list.querySelectorAll('.row.host')) {
                        hostElement.classList.toggle('group-eligible', canGroupWith(hostElement.rowData));
                    }
                    document.body.classList.add('dragging');
                }, 0);
            };
            element.ondragend = finishDrag;
        }

        /** Make a host or group row accept drops. */
        function attachDropTarget(element, row, depth) {
            element.ondragover = (event) => {
                if (!draggedId) return;
                event.preventDefault();
                event.stopPropagation();
                const zone = resolveDropZone(event, element, row, depth);
                event.dataTransfer.dropEffect = zone.kind === 'nochange' ? 'none' : 'move';
                paintDropZone(element, zone, event);
            };
            element.ondragleave = (event) => {
                if (hoveredRow === element && event.relatedTarget instanceof Node && !element.contains(event.relatedTarget)) clearHover();
            };
            element.ondrop = (event) => {
                if (!draggedId) return;
                event.preventDefault();
                event.stopPropagation();
                const zone = resolveDropZone(event, element, row, depth);
                if (zone.kind === 'create') {
                    postMessage({ type: 'move', host: draggedId, target: row.id, independent: false });
                } else if (zone.kind !== 'nochange') {
                    postMove(zone.groupId);
                }
                finishDrag();
            };
        }

        /** Rows that are not drop targets (folders, Favorites) just clear the hover state. */
        function attachInertRow(element) {
            element.ondragover = () => {
                if (draggedId) clearHover();
            };
        }

        // Empty space below the rows: move to the top level.
        const isEmptyArea = (target) => target === list || target.classList?.contains('empty');
        list.addEventListener('dragover', (event) => {
            if (!draggedId || !isEmptyArea(event.target)) return;
            clearHover();
            event.preventDefault();
            const grouped = Boolean(sourceGroupId());
            event.dataTransfer.dropEffect = grouped ? 'move' : 'none';
            if (grouped) list.classList.add('drop-root');
            showTooltip(event, describeDestination(null), grouped ? 'move' : 'nochange');
        });
        list.addEventListener('dragleave', (event) => {
            if (!list.contains(event.relatedTarget)) clearHover();
        });
        list.addEventListener('drop', (event) => {
            if (!draggedId || !isEmptyArea(event.target)) return;
            event.preventDefault();
            if (sourceGroupId()) postMove(null);
            finishDrag();
        });

        return {
            isDragging: () => Boolean(draggedId),
            cancel: finishDrag,
            attachDragSource,
            attachDropTarget,
            attachInertRow,
        };
    };
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
