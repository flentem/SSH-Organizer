// Drag and drop of hosts in the sidebar.
//
// Design rules (refined through daily use; keep them):
// - The horizontal pointer position picks the nesting level: a 14px root gutter at the
//   left edge, then a 12px band per ancestor group. An indentation guide shows the level.
// - Hosts are only grouped together through the explicit folder-plus icon on a host row.
//   Hovering, even for a long time, never groups anything (no hover timers).
// - Nothing changes the size or position of rows while dragging.
// - A compact one-line tooltip states the exact outcome and stays inside the Webview.
// - Dragging a host that is part of a multi-selection moves every selected host.
// - With the custom host order, the upper or lower half of a host row places the dragged
//   hosts before or after it.
// - Groups can be dragged too: the upper or lower edge of another group places it before or
//   after that group, the middle makes it a subgroup, the empty area moves it to the top level.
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
     * @param {(element: HTMLElement) => object[]} dependencies.selectionFor the selected host rows
     *   when `element` is part of a multi-selection, otherwise an empty list
     */
    sidebar.createDragAndDrop = function createDragAndDrop({ state, list, tooltip, postMessage, onDragFinished, selectionFor = () => [] }) {
        /** Row id of the host the drag started on, or null. */
        let draggedId = null;
        /** Row data of the host the drag started on. */
        let draggedRow = null;
        /** All dragged host rows: the selection, or just the dragged host. */
        let draggedRows = [];
        /** Row data of the group being dragged, or null. */
        let draggedGroup = null;
        let hoveredRow = null;

        const groups = () => state.settings.groups || [];
        const isDragged = (row) => draggedRows.some((dragged) => dragged.id === row.id);
        /** The group all dragged hosts are in; undefined when they are in different groups. */
        const sourceGroupId = () => {
            const ids = new Set(draggedRows.map((row) => row.groupId || null));
            return ids.size === 1 ? [...ids][0] : undefined;
        };
        const subject = () => (draggedRows.length > 1 ? draggedRows.length + ' hosts' : '');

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
                && !isDragged(row)
                && state.settings.drag?.grouping !== false
                && (!row.groupId || row.groupId !== sourceGroupId());
        }

        function describeDestination(groupId) {
            if (sourceGroupId() === groupId) return groupId ? 'Already in ' + groupName(groupId) : 'Already ungrouped';
            const what = subject() ? ' ' + subject() : '';
            return groupId ? 'Move' + what + ' into ' + groupName(groupId) : 'Ungroup' + what + ' — move to main list';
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
            draggedRows = [];
            draggedGroup = null;
            document.body.classList.remove('dragging', 'dragging-group');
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
                    text: (rowGroup ? 'Create subgroup in ' + groupName(rowGroup) : 'Create unnamed group') + (subject() ? ' with ' + (draggedRows.length + 1) + ' hosts' : ''),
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

            const bottom = event.clientY > rect.top + rect.height / 2;
            // Custom order: at the host's own level, place before or after it.
            if (state.settings.preferences?.sortHosts === 'custom' && row.type === 'host' && !isDragged(row) && groupId === rowGroup) {
                const place = bottom ? 'after' : 'before';
                return {
                    kind: 'move',
                    groupId,
                    level: depth,
                    text: 'Move ' + (subject() ? subject() + ' ' : '') + place + ' ' + row.label,
                    bottom,
                    placement: { relativeTo: row.id, place },
                };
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

        /** The move message; `hosts` lists every dragged host when there are several. */
        function moveMessage(fields) {
            const message = { type: 'move', host: draggedId, ...fields };
            if (draggedRows.length > 1) message.hosts = draggedRows.map((row) => row.id);
            return message;
        }

        function postMove(destinationGroup) {
            postMessage(moveMessage({ target: null, destinationGroup }));
        }

        /** A drag image saying "3 hosts", removed once the browser has captured it. */
        function setCountDragImage(event, count) {
            const image = document.createElement('div');
            image.className = 'drag-count';
            image.textContent = count + ' hosts';
            document.body.append(image);
            event.dataTransfer.setDragImage(image, -8, -8);
            setTimeout(() => image.remove(), 0);
        }

        /** Make a host row draggable. */
        function attachDragSource(element, row) {
            element.draggable = true;
            element.ondragstart = (event) => {
                draggedId = row.id;
                draggedRow = row;
                const selection = selectionFor(element).filter((selected) => selected.type === 'host');
                draggedRows = selection.length > 1 ? selection : [row];
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', 'ssh-organizer');
                if (draggedRows.length > 1) setCountDragImage(event, draggedRows.length);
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

        /** Make a group row draggable, to reorder or nest groups. */
        function attachGroupDragSource(element, row) {
            element.draggable = true;
            element.ondragstart = (event) => {
                draggedGroup = row;
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', 'ssh-organizer-group');
                setTimeout(() => {
                    if (draggedGroup) document.body.classList.add('dragging', 'dragging-group');
                }, 0);
            };
            element.ondragend = finishDrag;
        }

        /**
         * Where a dragged group would go when dropped on group `row`: before or after it (upper
         * or lower part of the row) or inside it (middle).
         * @returns {{ position: 'before'|'after'|'inside'|null, text: string }}
         */
        function resolveGroupDropZone(event, element, row) {
            const draggedId = draggedGroup.groupId;
            // Not onto itself, and not into its own subgroups.
            if (row.groupId === draggedId || groupChain(row.groupId).includes(draggedId)) {
                return { position: null, text: 'Cannot move a group into itself' };
            }
            const rect = element.getBoundingClientRect();
            const fraction = (event.clientY - rect.top) / rect.height;
            if (fraction < 0.3) return { position: 'before', text: 'Move before ' + row.label };
            if (fraction > 0.7) return { position: 'after', text: 'Move after ' + row.label };
            return { position: 'inside', text: 'Move into ' + row.label };
        }

        function paintGroupDropZone(element, zone, event, depth) {
            if (hoveredRow !== element) {
                clearHover();
                hoveredRow = element;
            }
            element.classList.remove(...DROP_CLASSES);
            if (zone.position === 'inside') {
                element.classList.add('drop-join');
            } else if (zone.position) {
                const indent = Math.min(element.clientWidth - 8, ROW_BASE_INDENT + LEVEL_WIDTH * depth);
                element.style.setProperty('--drop-indent', indent + 'px');
                element.classList.add('drop-insert');
                if (zone.position === 'after') element.classList.add('drop-bottom');
            }
            showTooltip(event, zone.text, zone.position ? 'move' : 'nochange');
        }

        /** Dragging a group over a row. @returns {boolean} true when handled */
        function handleGroupDragOver(event, element, row, depth) {
            if (!draggedGroup) return false;
            if (row.type !== 'group') {
                clearHover();
                return true;
            }
            event.preventDefault();
            event.stopPropagation();
            const zone = resolveGroupDropZone(event, element, row);
            event.dataTransfer.dropEffect = zone.position ? 'move' : 'none';
            paintGroupDropZone(element, zone, event, depth);
            return true;
        }

        /** Make a host or group row accept drops. */
        function attachDropTarget(element, row, depth) {
            element.ondragover = (event) => {
                if (handleGroupDragOver(event, element, row, depth)) return;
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
                if (draggedGroup) {
                    if (row.type !== 'group') return;
                    event.preventDefault();
                    event.stopPropagation();
                    const zone = resolveGroupDropZone(event, element, row);
                    if (zone.position) postMessage({ type: 'moveGroup', group: draggedGroup.id, target: row.id, position: zone.position });
                    finishDrag();
                    return;
                }
                if (!draggedId) return;
                event.preventDefault();
                event.stopPropagation();
                const zone = resolveDropZone(event, element, row, depth);
                if (zone.kind === 'create') {
                    postMessage(moveMessage({ target: row.id, independent: false }));
                } else if (zone.placement) {
                    postMessage(moveMessage({ target: null, destinationGroup: zone.groupId, ...zone.placement }));
                } else if (zone.kind !== 'nochange') {
                    postMove(zone.groupId);
                }
                finishDrag();
            };
        }

        /** Rows that are not drop targets (folders, Favorites) just clear the hover state. */
        function attachInertRow(element) {
            element.ondragover = () => {
                if (draggedId || draggedGroup) clearHover();
            };
        }

        // Empty space below the rows: move to the top level.
        const isEmptyArea = (target) => target === list || target.classList?.contains('empty');
        list.addEventListener('dragover', (event) => {
            if (draggedGroup && isEmptyArea(event.target)) {
                clearHover();
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                list.classList.add('drop-root');
                showTooltip(event, 'Move ' + draggedGroup.label + ' to the top level', 'move');
                return;
            }
            if (!draggedId || !isEmptyArea(event.target)) return;
            clearHover();
            event.preventDefault();
            const grouped = sourceGroupId() !== null;
            event.dataTransfer.dropEffect = grouped ? 'move' : 'none';
            if (grouped) list.classList.add('drop-root');
            showTooltip(event, describeDestination(null), grouped ? 'move' : 'nochange');
        });
        list.addEventListener('dragleave', (event) => {
            if (!list.contains(event.relatedTarget)) clearHover();
        });
        list.addEventListener('drop', (event) => {
            if (draggedGroup && isEmptyArea(event.target)) {
                event.preventDefault();
                postMessage({ type: 'moveGroup', group: draggedGroup.id, target: null, position: 'root' });
                finishDrag();
                return;
            }
            if (!draggedId || !isEmptyArea(event.target)) return;
            event.preventDefault();
            if (sourceGroupId() !== null) postMove(null);
            finishDrag();
        });

        return {
            isDragging: () => Boolean(draggedId || draggedGroup),
            cancel: finishDrag,
            attachDragSource,
            attachGroupDragSource,
            attachDropTarget,
            attachInertRow,
        };
    };
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
