// Sidebar entry point: renders rows, wires the toolbar and talks to the extension host.
//
// Messages to the extension host:
//   { type: 'ready' } | { type: 'search', q } | { type: 'action', action, id? }
//   { type: 'form', action, id?, value } | { type: 'move', host, hosts?, target, destinationGroup?, independent? }
//   { type: 'moveGroup', group, target, position } | { type: 'bulk', action, ids, value }
// Messages from the extension host:
//   data, revealGroup, formResult, openForm, refreshResult, newHost, identityFile, query, focus
(function (sidebar) {
    'use strict';

    const { createElement } = window.WebviewDom;
    const vscode = acquireVsCodeApi();
    const searchInput = document.getElementById('q');
    const list = document.getElementById('list');

    const ROW_INDENT = 12;
    const ROW_BASE_PADDING = 2;
    /** Keep the refresh animation visible long enough to be noticed. */
    const MIN_REFRESH_ANIMATION_MS = 350;

    const SYNC_ICONS = {
        disabled: 'cloudOff',
        idle: 'cloud',
        success: 'cloudCheck',
        ready: 'cloudCheck',
        pending: 'cloudUpload',
        syncing: 'cloudSync',
        error: 'cloudError',
        conflict: 'cloudError',
    };

    const state = {
        settings: {},
        rows: [],
        /** Context-menu actions per row type, provided by the extension host. */
        rowActions: {},
        /** Actions available when several rows are selected, per row type. */
        bulkActions: {},
        expanded: new Set(vscode.getState()?.expanded || []),
    };
    let redrawAfterDrag = false;
    let refreshStartedAt = 0;

    // ---- Messaging ----

    const postMessage = (message) => vscode.postMessage(message);
    const postAction = (action, row) => postMessage({ type: 'action', action, id: row?.id });
    /** Submit a form. For a multi-selection (`row.type === 'bulk'`) it applies to every selected row. */
    const postForm = (action, row, value) => (row?.type === 'bulk'
        ? postMessage({ type: 'bulk', action, ids: row.ids, value })
        : postMessage({ type: 'form', action, id: row?.id, value }));

    // ---- Modules ----

    let forms;
    const menus = sidebar.createContextMenus({
        state,
        openForm: (action, row) => forms.open(action, row),
        postAction,
        postForm,
        applyTagFilter: (names) => applyTagFilter(names),
    });
    forms = sidebar.createForms({
        state,
        closeMenus: menus.close,
        postForm,
        requestIdentityFile: () => postMessage({ type: 'pickIdentityFile' }),
    });
    const dragAndDrop = sidebar.createDragAndDrop({
        state,
        list,
        tooltip: document.getElementById('dragTip'),
        postMessage,
        selectionFor: (element) => (keyboard.isSelected(element) ? keyboard.selectedRows() : []),
        onDragFinished() {
            if (!redrawAfterDrag) return;
            redrawAfterDrag = false;
            draw();
        },
    });
    sidebar.createHoverCard({
        list,
        tagColor: (name) => tagColor(name),
        isBusy: () => menus.isOpen() || forms.isOpen() || dragAndDrop.isDragging(),
    });
    const keyboard = sidebar.createKeyboardNavigation({
        list,
        state,
        isBusy: () => menus.isOpen() || forms.isOpen() || dragAndDrop.isDragging(),
        isFiltered: () => Boolean(searchInput.value),
        redraw: () => {
            persistViewState();
            draw();
        },
        activate: (row) => {
            if (row.type === 'host') connectWithDefaultWindow(row);
            else toggleRow(row);
        },
        toggle: toggleRow,
        openMenu: (event, row, element) => openRowMenu(event, row, element),
    });

    /** Open the menu for a row, or the multi-selection menu when the row is part of one. */
    function openRowMenu(event, row, element) {
        const selection = keyboard.isSelected(element) ? keyboard.selectedRows() : [];
        if (selection.length > 1) menus.showBulkMenu(event, selection);
        else menus.openFromButton(event, row, element);
    }

    function persistViewState() {
        vscode.setState({ expanded: [...state.expanded], q: searchInput.value });
    }

    function iconButton(iconName, title, onClick) {
        const button = createElement('button');
        button.title = title;
        button.setAttribute('aria-label', title);
        button.append(sidebar.icon(iconName));
        button.onclick = (event) => {
            event.stopPropagation();
            onClick(event);
        };
        return button;
    }

    function connectWithDefaultWindow(row) {
        postAction(state.settings.preferences?.defaultWindow === 'new' ? 'open' : 'openCurrent', row);
    }

    // ---- Rendering ----

    function rowIcon(row) {
        const preferred = state.settings.preferences?.icon;
        const name = row.type === 'host' && ['server', 'terminal'].includes(preferred) ? preferred : row.type;
        const icon = sidebar.icon(name);
        if (row.color && /^#[0-9a-f]{6}$/i.test(row.color)) icon.style.color = row.color;
        else if (row.color && /^charts\.[a-z]+$/.test(row.color)) icon.style.color = 'var(--vscode-' + row.color.replace('.', '-') + ')';
        else if (row.type === 'group') icon.style.color = 'var(--vscode-charts-blue)';
        else if (row.type === 'favorites') icon.style.color = 'var(--vscode-charts-yellow)';
        else if (row.type === 'recent') icon.style.color = 'var(--vscode-charts-purple, #c084fc)';
        else icon.classList.add('muted');
        return icon;
    }

    function rowButtons(row, element) {
        const buttons = createElement('span', 'actions');
        if (row.type === 'host' || row.type === 'folder') {
            buttons.append(
                iconButton('connect', 'Connect in current window', () => postAction('openCurrent', row)),
                iconButton('open', 'Connect in new window', () => postAction('open', row)),
            );
        }
        if (state.rowActions[row.type]) {
            buttons.append(iconButton('more', 'More actions (Alt-click for alternative menu)', (event) => openRowMenu(event, row, element)));
        }
        return buttons;
    }

    function toggleRow(row) {
        if (row.children.length) {
            if (state.expanded.has(row.key)) state.expanded.delete(row.key);
            else state.expanded.add(row.key);
            persistViewState();
            draw();
        } else if (row.type === 'folder') {
            postAction('open', row);
        }
    }

    /** The color of a tag defined in the settings, or undefined. */
    function tagColor(name) {
        const color = (state.settings.tags || []).find((tag) => tag.name === name)?.color;
        return /^#[0-9a-f]{6}$/i.test(color || '') ? color : undefined;
    }

    /** Colored dots for the host's defined tags (at most three). */
    function tagDots(row) {
        const colors = (row.tags || []).map(tagColor).filter(Boolean).slice(0, 3);
        if (!colors.length) return null;
        const dots = createElement('span', 'tag-dots');
        dots.setAttribute('aria-label', 'Tags: ' + row.tags.join(', '));
        for (const color of colors) {
            const dot = createElement('span', 'tag-dot');
            dot.style.backgroundColor = color;
            dots.append(dot);
        }
        return dots;
    }

    /** True unless the user turned off double-click to connect in the settings. */
    function doubleClickConnects() {
        return state.settings.preferences?.doubleClickToConnect !== false;
    }

    function createRowElement(row, depth, path) {
        const element = createElement('div', 'row ' + row.type);
        element.rowData = row;
        element.dataset.path = path;
        element.setAttribute('role', 'treeitem');
        element.style.paddingLeft = ROW_BASE_PADDING + depth * ROW_INDENT + 'px';
        element.tabIndex = 0;
        // The hover card shows the details; screen readers get them as a description.
        element.setAttribute('aria-description', [row.description, row.target?.hostname, row.note].filter(Boolean).join('. '));
        if (state.rowActions[row.type]) {
            // Read by VS Code to show the native context menu contributed in package.json.
            // Items hidden in the settings: `sshOrganizerHide_<action>` hides them in VS Code's menu.
            const hidden = Object.fromEntries((state.settings.preferences?.hiddenMenuItems || [])
                .filter((key) => key.startsWith(row.type + '.'))
                .map((key) => ['sshOrganizerHide_' + key.slice(row.type.length + 1), true]));
            element.setAttribute('data-vscode-context', JSON.stringify({
                ...hidden,
                webviewSection: 'sshOrganizerRow',
                sshOrganizerKind: row.type,
                sshOrganizerNode: row.id,
                sshOrganizerHasLink: Boolean(row.link),
                sshOrganizerHasCommands: Boolean(row.commands?.length),
                sshOrganizerHasForwards: Boolean(row.forwards?.length),
                preventDefaultContextMenuItems: true,
            }));
        }

        const expanded = state.expanded.has(row.key) || Boolean(searchInput.value);
        if (row.children.length) element.setAttribute('aria-expanded', String(expanded));
        const chevron = createElement('span', 'chev');
        if (row.children.length) chevron.append(sidebar.icon(expanded ? 'down' : 'right'));
        const icon = createElement('span', 'row-icon');
        icon.append(rowIcon(row));
        if (row.reachable === 'down') {
            // Small red dot: the optional reachability check got no answer on the SSH port.
            const dot = createElement('span', 'down-dot');
            dot.setAttribute('aria-label', 'Not reachable');
            icon.append(dot);
        }
        if (row.openWindow) {
            // Small green dot on the icon: a VS Code window is connected to this host.
            const dot = createElement('span', 'open-dot');
            dot.setAttribute('aria-label', 'Open in a VS Code window');
            icon.append(dot);
        }
        element.append(chevron, icon, createElement('span', 'label', row.label));
        const dots = tagDots(row);
        if (dots) element.append(dots);
        if (row.warning) {
            const warningIcon = sidebar.icon('warning');
            warningIcon.classList.add('warning-indicator', row.warning);
            warningIcon.setAttribute('aria-label', row.warning === 'danger' ? 'Danger: connection warning' : 'Caution: connection warning');
            element.append(warningIcon);
        }
        if (row.note) {
            const noteIcon = sidebar.icon('note');
            noteIcon.classList.add('note-indicator');
            noteIcon.setAttribute('aria-label', 'Has a note');
            element.append(noteIcon);
        }
        if (row.missing) element.append(createElement('span', 'muted', '↓'));
        element.append(rowButtons(row, element));

        element.onclick = (event) => {
            // Ctrl/Cmd/Shift+click only changes the selection.
            if (keyboard.handleModifiedClick(event, element)) return;
            keyboard.select(element);
            toggleRow(row);
        };
        element.ondblclick = () => {
            if (row.type === 'host' && doubleClickConnects()) connectWithDefaultWindow(row);
        };
        element.oncontextmenu = (event) => {
            // Like a file explorer: right-clicking outside the selection selects that row.
            if (!keyboard.isSelected(element)) keyboard.select(element, false);
            const selection = keyboard.selectedRows();
            if (selection.length > 1) menus.showBulkMenu(event, selection);
            else menus.handleRowContextMenu(event, row);
        };

        if (row.type === 'host') {
            const groupTarget = createElement('span', 'group-drop-icon');
            groupTarget.append(sidebar.icon('add'));
            groupTarget.setAttribute('aria-label', 'Create group');
            element.append(groupTarget);
            dragAndDrop.attachDragSource(element, row);
        }
        if (row.type === 'group') dragAndDrop.attachGroupDragSource(element, row);
        if (row.type === 'group' || row.type === 'host') dragAndDrop.attachDropTarget(element, row, depth);
        else dragAndDrop.attachInertRow(element);
        return { element, expanded };
    }

    function appendRow(row, depth, parentPath) {
        const path = parentPath + '/' + row.key;
        const { element, expanded } = createRowElement(row, depth, path);
        list.append(element);
        if (expanded) {
            for (const child of row.children) appendRow(child, depth + 1, path);
        }
    }

    function draw() {
        // Redrawing during a drag would destroy the row being dragged.
        if (dragAndDrop.isDragging()) {
            redrawAfterDrag = true;
            return;
        }
        list.replaceChildren();
        if (!state.rows.length) {
            list.append(createElement('div', 'empty', searchInput.value ? 'No matching hosts' : 'No SSH hosts found'));
            return;
        }
        for (const row of state.rows) appendRow(row, 0, '');
        keyboard.restoreSelection();
    }

    function renderSyncStatus(statusText) {
        const button = document.getElementById('sync');
        const indicator = state.settings.syncIndicator
            || { kind: 'idle', text: statusText || 'Not checked', detail: statusText || 'Sync now', pending: false };
        if (button.dataset.state !== indicator.kind) {
            button.replaceChildren(sidebar.icon(SYNC_ICONS[indicator.kind] || 'cloud'));
            button.dataset.state = indicator.kind;
        }
        button.dataset.pending = String(Boolean(indicator.pending));
        button.disabled = indicator.kind === 'disabled' || indicator.kind === 'syncing';
        button.title = indicator.detail || indicator.text;
        button.setAttribute('aria-label', 'Sync: ' + indicator.text + (button.disabled ? '' : '. Click to synchronize'));

        const status = document.getElementById('status');
        status.textContent = indicator.text;
        status.title = indicator.detail || indicator.text;
    }

    function applyPreferences() {
        const preferences = state.settings.preferences || {};
        document.body.classList.toggle('comfortable', preferences.density === 'comfortable');
        document.body.classList.toggle('no-animations', preferences.animations === false);
        document.body.classList.toggle('no-guides', preferences.showGuides === false);
    }

    // ---- Search and toolbar ----

    /** The tags in the search box ("#php8 #acme"), which the tag filter button reflects. */
    function activeTagFilter() {
        return searchInput.value.split(/\s+/).filter((word) => word.startsWith('#') && word.length > 1).map((word) => word.slice(1).toLowerCase());
    }

    /** Show only hosts with these tags, by putting them in the search box ([] clears it). */
    function applyTagFilter(names) {
        searchInput.value = names.map((name) => '#' + name).join(' ');
        sendSearch();
    }

    function sendSearch() {
        document.getElementById('tagFilter').classList.toggle('active', activeTagFilter().length > 0);
        persistViewState();
        postMessage({ type: 'search', q: searchInput.value });
    }

    function clearSearch() {
        searchInput.value = '';
        sendSearch();
    }

    function startRefreshAnimation(button) {
        refreshStartedAt = performance.now();
        button.classList.add('spinning');
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
    }

    function finishRefreshAnimation() {
        const button = document.getElementById('refresh');
        const remaining = Math.max(0, MIN_REFRESH_ANIMATION_MS - (performance.now() - refreshStartedAt));
        setTimeout(() => {
            button.classList.remove('spinning');
            button.disabled = false;
            button.removeAttribute('aria-busy');
        }, remaining);
    }

    function setUpToolbar() {
        document.getElementById('searchIcon').append(sidebar.icon('search'));
        searchInput.value = vscode.getState()?.q || '';
        searchInput.oninput = sendSearch;
        searchInput.onkeydown = (event) => {
            if (event.key === 'Escape') clearSearch();
        };
        document.getElementById('clear').onclick = () => {
            clearSearch();
            searchInput.focus();
        };

        const toolbar = [
            ['newHost', 'newHost', () => forms.open('newHost')],
            ['group', 'add', () => forms.open('addGroup')],
            ['sort', 'sort', (button, event) => {
                event.stopPropagation();
                if (menus.isOpen()) menus.close();
                else menus.showSortMenu(button, state.settings.preferences?.sortHosts || 'name', (value) => postMessage({ type: 'setSort', value }));
            }],
            ['tagFilter', 'tag', (button, event) => {
                // The click must not reach the "click outside closes the menu" handler.
                event.stopPropagation();
                if (menus.isOpen()) menus.close();
                else menus.showTagFilter(button, activeTagFilter());
            }],
            ['sync', 'cloud', () => postAction('syncNow')],
            ['refresh', 'refresh', (button) => {
                startRefreshAnimation(button);
                postAction('refresh');
            }],
            ['settings', 'settings', () => postAction('configureSync')],
        ];
        for (const [id, iconName, onClick] of toolbar) {
            const button = document.getElementById(id);
            button.append(sidebar.icon(iconName));
            button.onclick = (event) => onClick(button, event);
        }
    }

    // ---- Events ----

    function findRow(rows, id) {
        for (const row of rows) {
            if (row.id === id) return row;
            const child = findRow(row.children || [], id);
            if (child) return child;
        }
        return null;
    }

    const messageHandlers = {
        data(message) {
            state.rows = message.rows;
            state.settings = message.settings || {};
            state.rowActions = message.rowActions || {};
            state.bulkActions = message.bulkActions || {};
            applyPreferences();
            renderSyncStatus(message.status);
            draw();
        },
        revealGroup(message) {
            state.expanded.add(message.key);
            persistViewState();
            draw();
        },
        formResult(message) {
            if (!forms.showResult(message)) list.prepend(createElement('div', 'empty', message.error));
        },
        openForm(message) {
            const row = findRow(state.rows, message.id);
            if (row) forms.open(message.action, row);
        },
        refreshResult: finishRefreshAnimation,
        newHost: () => forms.open('newHost'),
        identityFile: (message) => forms.setIdentityFile(message.path),
        query(message) {
            searchInput.value = message.q;
            persistViewState();
        },
        focus: () => searchInput.focus(),
    };

    window.addEventListener('message', (event) => {
        const message = event.data;
        if (message && Object.hasOwn(messageHandlers, message.type)) messageHandlers[message.type](message);
    });

    document.addEventListener('click', (event) => {
        if (menus.isOpen() && !menus.containsTarget(event.target)) menus.close();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (dragAndDrop.isDragging()) dragAndDrop.cancel();
        menus.close();
        forms.dismiss();
    });

    setUpToolbar();
    sendSearch();
    postMessage({ type: 'ready' });
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
