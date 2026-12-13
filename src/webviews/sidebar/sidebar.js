// Sidebar entry point: renders rows, wires the toolbar and talks to the extension host.
//
// Messages to the extension host:
//   { type: 'ready' } | { type: 'search', q } | { type: 'action', action, id? }
//   { type: 'form', action, id?, value } | { type: 'move', host, hosts?, target, destinationGroup?, independent? }
//   { type: 'moveGroup', group, target, position } | { type: 'bulk', action, ids, value }
// Messages from the extension host:
//   data, revealGroup, formResult, openForm, refreshResult, newHost, identityFile, query, focus, shortcut
(function (sidebar) {
    'use strict';

    const { createElement } = window.WebviewDom;
    const vscode = acquireVsCodeApi();
    const searchInput = document.getElementById('q');
    const list = document.getElementById('list');
    const filterPanel = document.getElementById('filters');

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

    const STATUS_LABELS = {
        up: 'Reachable',
        down: 'Not reachable',
        unknown: 'Not checked',
        mixed: 'Some hosts are not reachable',
    };

    const savedState = vscode.getState() || {};
    const state = {
        settings: {},
        rows: [],
        /** Filter chips: tags, providers and top-level groups, with their number of hosts. */
        facets: { tags: [], providers: [], groups: [] },
        /** The chosen filter chips. */
        filters: { tags: [], providers: [], groups: [], ...(savedState.filters || {}) },
        /** Context-menu actions per row type, provided by the extension host. */
        rowActions: {},
        /** Actions available when several rows are selected, per row type. */
        bulkActions: {},
        expanded: new Set(savedState.expanded || []),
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
            if (row.type === 'host' || row.type === 'folder') connectRow(row);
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
        vscode.setState({ expanded: [...state.expanded], q: searchInput.value, filters: state.filters, filtersOpen: !filterPanel.hidden });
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

    /** The drawing of a row: the host's or group's own or automatic icon, else the default. */
    function iconName(row) {
        if (row.type === 'host') {
            if (row.icon && sidebar.icons[row.icon]) return row.icon;
            const preferred = state.settings.preferences?.icon;
            return ['server', 'terminal'].includes(preferred) ? preferred : 'host';
        }
        if (row.type === 'group' && row.icon && row.icon !== 'folder' && sidebar.icons[row.icon]) return row.icon;
        return row.type;
    }

    function rowIcon(row) {
        const icon = sidebar.icon(iconName(row));
        const isHex = (color) => /^#[0-9a-f]{6}$/i.test(color || '');
        // A host's own color first, then its icon's color, then a color inherited from its group.
        const iconFirst = !row.ownColor && isHex(row.iconColor) && !row.disabled;
        if (iconFirst) icon.style.color = row.iconColor;
        else if (isHex(row.color)) icon.style.color = row.color;
        else if (row.color && /^charts\.[a-z]+$/.test(row.color)) icon.style.color = 'var(--vscode-' + row.color.replace('.', '-') + ')';
        else if (row.disabled) icon.classList.add('muted');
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
                iconButton('terminal', 'Open in terminal (' + formatKeys('Alt+Enter') + ')', () => postAction('openTerminal', row)),
                iconButton('connect', 'Connect in current window', () => postAction('openCurrent', row)),
                iconButton('open', 'Connect in new window (' + formatKeys('Mod+Enter') + ')', () => postAction('open', row)),
            );
        }
        if (state.rowActions[row.type]) {
            buttons.append(iconButton('more', 'More actions (Alt-click for alternative menu)', (event) => openRowMenu(event, row, element)));
        }
        return buttons;
    }

    function toggleRow(row) {
        if (!row.children.length) return;
        if (state.expanded.has(row.key)) state.expanded.delete(row.key);
        else state.expanded.add(row.key);
        persistViewState();
        draw();
    }

    /** Connect to a host, or open a remote folder, the way the settings say. */
    function connectRow(row) {
        if (row.type === 'host') connectWithDefaultWindow(row);
        else if (row.type === 'folder') postAction('open', row);
    }

    /** The color of a tag defined in the settings, or undefined. */
    function tagColor(name) {
        const color = (state.settings.tags || []).find((tag) => tag.name === name)?.color;
        return /^#[0-9a-f]{6}$/i.test(color || '') ? color : undefined;
    }

    /** Colored dots for the host's defined tags (at most three); the details show tags instead. */
    function tagDots(row) {
        if (showsDetails() && row.tags?.length) return null;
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

    function showsDetails() {
        return state.settings.preferences?.showDetails !== false;
    }

    /** `deploy@web.example.com:2222` */
    function addressOf(target = {}) {
        if (!target.hostname) return '';
        return (target.user ? target.user + '@' : '') + target.hostname + (target.port && target.port !== 22 ? ':' + target.port : '');
    }

    /** The status dot on the icon: hosts while the check is on, groups with checked hosts. */
    function statusDot(row) {
        let status;
        if (row.type === 'host') {
            if (row.disabled) return null;
            if (row.reachable) status = row.reachable;
            else if (state.settings.preferences?.checkReachability === true) status = 'unknown';
            else return null;
        } else if (row.type === 'group' && (row.upCount || row.downCount)) {
            if (!row.downCount) status = 'up';
            else status = row.upCount ? 'mixed' : 'down';
        } else {
            return null;
        }
        const dot = createElement('span', 'status-dot ' + status);
        dot.setAttribute('aria-label', STATUS_LABELS[status]);
        return dot;
    }

    /**
     * Muted text after the name. Hosts: address, provider and tags (when details are on),
     * a star for favorites outside the Favorites section, "disabled". Groups: host count.
     */
    function detailsElement(row, inFavorites) {
        const details = createElement('span', 'details');
        if (row.type === 'group' && row.hostCount) {
            details.append(createElement('span', 'count', String(row.hostCount)));
            if (row.downCount) details.append(createElement('span', 'down-count', ' · ' + row.downCount + ' down'));
        }
        if (row.type !== 'host') return details;
        if (row.favorite && !inFavorites) {
            const star = sidebar.icon('star');
            star.classList.add('fav-star');
            star.setAttribute('aria-label', 'Favorite');
            details.append(star);
        }
        if (row.disabled) details.append(createElement('span', 'disabled-label', 'disabled'));
        if (!showsDetails()) return details;
        const parts = [addressOf(row.target), row.provider].filter(Boolean);
        if (parts.length) details.append(createElement('span', 'address', parts.join(' · ')));
        for (const tag of row.tags || []) {
            const chip = createElement('span', 'tag-text', '#' + tag);
            const color = tagColor(tag);
            if (color) chip.style.color = color;
            details.append(chip);
        }
        return details;
    }

    /** What connects: 'double' (click), 'single' or 'never' (only Enter and the buttons). */
    function connectClick() {
        const preferences = state.settings.preferences || {};
        if (['double', 'single', 'never'].includes(preferences.clickToConnect)) return preferences.clickToConnect;
        return preferences.doubleClickToConnect === false ? 'never' : 'double';
    }

    function createRowElement(row, depth, path, inFavorites) {
        const element = createElement('div', 'row ' + row.type + (row.disabled ? ' disabled' : ''));
        element.rowData = row;
        element.dataset.path = path;
        element.setAttribute('role', 'treeitem');
        element.style.paddingLeft = ROW_BASE_PADDING + depth * ROW_INDENT + 'px';
        element.tabIndex = 0;
        // The hover card shows the details; screen readers get them as a description.
        element.setAttribute('aria-description', [row.description, row.target?.hostname, row.provider, row.disabled ? 'Disabled' : '', row.note].filter(Boolean).join('. '));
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
                sshOrganizerDisabled: Boolean(row.disabled),
                sshOrganizerCanDisable: row.type === 'host' ? !row.disabled : (row.hostCount || 0) > (row.disabledCount || 0),
                sshOrganizerCanEnable: row.type === 'host' ? Boolean(row.disabled) : (row.disabledCount || 0) > 0,
                preventDefaultContextMenuItems: true,
            }));
        }

        const expanded = state.expanded.has(row.key) || Boolean(searchInput.value) || filtersActive();
        if (row.children.length) element.setAttribute('aria-expanded', String(expanded));
        const chevron = createElement('span', 'chev');
        if (row.children.length) chevron.append(sidebar.icon(expanded ? 'down' : 'right'));
        const icon = createElement('span', 'row-icon');
        icon.append(rowIcon(row));
        // Green, red or grey dot: the optional status check (yellow on a group with both).
        const status = statusDot(row);
        if (status) icon.append(status);
        if (row.openWindow) {
            // Small blue dot on the icon: a VS Code window is connected to this host.
            const dot = createElement('span', 'open-dot');
            dot.setAttribute('aria-label', 'Open in a VS Code window');
            icon.append(dot);
        }
        element.append(chevron, icon, createElement('span', 'label', row.label), detailsElement(row, inFavorites));
        if (row.keyMissing) {
            const keyIcon = sidebar.icon('warning');
            keyIcon.classList.add('key-indicator');
            keyIcon.setAttribute('aria-label', 'Key file not on this computer');
            element.append(keyIcon);
        }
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
            // A click on a host's chevron only expands its folders.
            if (connectClick() === 'single' && !event.target.closest('.chev')) connectRow(row);
            else toggleRow(row);
        };
        element.ondblclick = (event) => {
            if (connectClick() === 'double' && !event.target.closest('.chev')) connectRow(row);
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

    function appendRow(row, depth, parentPath, inFavorites = row.type === 'favorites') {
        const path = parentPath + '/' + row.key;
        const { element, expanded } = createRowElement(row, depth, path, inFavorites);
        list.append(element);
        if (expanded) {
            for (const child of row.children) appendRow(child, depth + 1, path, inFavorites);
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
            list.append(createElement('div', 'empty', searchInput.value || filtersActive() ? 'No matching hosts' : 'No SSH hosts found'));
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

    // ---- Search, filter chips and toolbar ----

    function filtersActive() {
        return ['tags', 'providers', 'groups'].some((kind) => state.filters[kind]?.length);
    }

    function sendSearch() {
        persistViewState();
        postMessage({ type: 'search', q: searchInput.value });
    }

    function sendFilters() {
        persistViewState();
        renderFilters();
        postMessage({ type: 'filter', value: state.filters });
    }

    function toggleChip(kind, value) {
        const current = state.filters[kind] || [];
        state.filters = { ...state.filters, [kind]: current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value] };
        sendFilters();
    }

    /**
     * The filter panel under the search box: a row of chips per kind with the number of
     * hosts. Chips in one row mean "any of them", rows together mean "all of them".
     */
    function renderFilters() {
        const button = document.getElementById('filter');
        const activeCount = ['tags', 'providers', 'groups'].reduce((total, kind) => total + (state.filters[kind]?.length || 0), 0);
        button.classList.toggle('active', activeCount > 0);
        button.title = activeCount ? 'Filters (' + activeCount + ' active)' : 'Filter by tag, provider or group';
        filterPanel.replaceChildren();
        const kinds = [
            ['tags', 'Tags', state.facets.tags.map((tag) => [tag.name, '#' + tag.name, tag.hosts, tagColor(tag.name)])],
            ['providers', 'Providers', state.facets.providers.map((provider) => [provider.name, provider.name, provider.hosts])],
            ['groups', 'Groups', state.facets.groups.map((group) => [group.id, group.name, group.hosts])],
        ];
        for (const [kind, title, chips] of kinds) {
            // Chosen chips stay visible even when no host has them any more.
            const known = new Set(chips.map(([value]) => value));
            for (const value of state.filters[kind] || []) {
                if (!known.has(value)) chips.push([value, kind === 'tags' ? '#' + value : value, 0]);
            }
            if (!chips.length) continue;
            const row = createElement('div', 'filter-row');
            row.append(createElement('span', 'filter-title', title));
            const chipList = createElement('span', 'chips');
            for (const [value, label, count, color] of chips) {
                const chip = createElement('button', 'chip');
                chip.type = 'button';
                const pressed = (state.filters[kind] || []).includes(value);
                chip.setAttribute('aria-pressed', String(pressed));
                if (color) {
                    const dot = createElement('span', 'tag-dot');
                    dot.style.backgroundColor = color;
                    chip.append(dot);
                }
                chip.append(createElement('span', '', label), createElement('span', 'chip-count', String(count)));
                chip.onclick = () => toggleChip(kind, value);
                chipList.append(chip);
            }
            row.append(chipList);
            filterPanel.append(row);
        }
        if (!filterPanel.childElementCount) filterPanel.append(createElement('div', 'filter-empty', 'Add tags to hosts, or create groups, to filter by them.'));
        const footer = createElement('div', 'filter-footer');
        if (activeCount) {
            const clear = createElement('button', 'link', 'Clear filters');
            clear.type = 'button';
            clear.onclick = () => {
                state.filters = { tags: [], providers: [], groups: [] };
                sendFilters();
            };
            footer.append(clear);
        }
        const manage = createElement('button', 'link', 'Manage tags…');
        manage.type = 'button';
        manage.onclick = () => postAction('manageTags');
        footer.append(manage);
        filterPanel.append(footer);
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
        searchInput.value = savedState.q || '';
        filterPanel.hidden = !savedState.filtersOpen;
        document.getElementById('filter').setAttribute('aria-expanded', String(!filterPanel.hidden));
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
            ['filter', 'filter', (button) => {
                filterPanel.hidden = !filterPanel.hidden;
                button.setAttribute('aria-expanded', String(!filterPanel.hidden));
                persistViewState();
            }],
            ['home', 'home', () => postAction('home')],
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
            if (message.facets) state.facets = message.facets;
            applyPreferences();
            renderSyncStatus(message.status);
            renderFilters();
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
        shortcut: (message) => runShortcut(message.action),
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

    // ---- Keyboard shortcuts ----

    const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');

    /** 'Mod+Shift+D' -> 'Ctrl+Shift+D', or '⌘⇧D' on macOS. */
    function formatKeys(keys) {
        if (!IS_MAC) return keys.replace('Mod', 'Ctrl');
        const symbols = { Mod: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃', Enter: '↩', Delete: '⌘⌫' };
        return keys.split('+').map((part) => symbols[part] || part).join('');
    }
    sidebar.formatKeys = formatKeys;

    /** The focused row, or the selection when the focused row is part of a multi-selection. */
    function shortcutTargets() {
        const element = document.activeElement?.closest?.('.row');
        if (!element?.rowData) return null;
        const selection = keyboard.isSelected(element) ? keyboard.selectedRows() : [];
        return { row: element.rowData, rows: selection.length > 1 ? selection : [element.rowData] };
    }

    /** Run an action on the focused row, or as a bulk action on the multi-selection. */
    function runOnTargets(action, targets, bulkTypes) {
        const { row, rows } = targets;
        if (rows.length > 1) {
            if (!rows.every((candidate) => (state.bulkActions[candidate.type] || []).includes(action))) return;
            postMessage({ type: 'bulk', action, ids: rows.map((candidate) => candidate.id), value: null });
            return;
        }
        if (bulkTypes.includes(row.type) && (state.rowActions[row.type] || []).includes(action)) postAction(action, row);
    }

    /** A shortcut from the keyboard or from VS Code's keybinding (`sshOrganizer.listShortcut`). */
    function runShortcut(action) {
        const targets = shortcutTargets();
        if (!targets) return false;
        const { row } = targets;
        switch (action) {
            case 'open':
            case 'openTerminal':
                runOnTargets(action, targets, ['host', 'folder']);
                return true;
            case 'runCommand':
                runOnTargets(action, targets, ['host']);
                return true;
            case 'favorite':
                runOnTargets(action, targets, ['host']);
                return true;
            case 'copySshCommand':
                if (row.type === 'host') postAction('copySshCommand', row);
                else if (row.type === 'folder') postAction('copyPath', row);
                return true;
            case 'editHost':
                if (row.type === 'host') forms.open('editHost', row);
                else if (row.type === 'group') forms.open('rename', row);
                return true;
            case 'duplicateHost':
                if (row.type === 'host') forms.open('duplicateHost', row);
                return true;
            case 'deleteHost': {
                const byType = { host: 'deleteHost', folder: 'removeFolder', group: 'deleteGroup' };
                const actionFor = byType[row.type];
                if (actionFor && targets.rows.every((candidate) => candidate.type === row.type)) runOnTargets(actionFor, targets, [row.type]);
                return true;
            }
            default:
                return false;
        }
    }

    /** Key -> shortcut action; Ctrl+Shift+D comes from VS Code's keybinding instead. */
    function shortcutFor(event) {
        const mod = event.ctrlKey || event.metaKey;
        const key = event.key;
        if (key === 'Enter' && mod && !event.shiftKey && !event.altKey) return 'open';
        if (key === 'Enter' && event.altKey && !mod) return 'openTerminal';
        if (key === 'Enter' && event.shiftKey && !mod && !event.altKey) return 'runCommand';
        if (key === 'F2' && !mod && !event.altKey) return 'editHost';
        if (mod && !event.shiftKey && !event.altKey && key.toLowerCase() === 'd') return 'favorite';
        if (mod && !event.shiftKey && !event.altKey && key.toLowerCase() === 'c') return 'copySshCommand';
        if (key === 'Delete' || (event.metaKey && key === 'Backspace')) return 'deleteHost';
        return null;
    }

    // Capture phase: runs before the list's own keys (Enter connects, letters search).
    document.addEventListener('keydown', (event) => {
        if (menus.isOpen() || forms.isOpen() || dragAndDrop.isDragging()) return;
        if (event.target.closest?.('input, textarea, select, .menu, .formbox, .filters')) return;
        const mod = event.ctrlKey || event.metaKey;
        if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
            event.preventDefault();
            searchInput.focus();
            searchInput.select();
            return;
        }
        const action = shortcutFor(event);
        if (action && runShortcut(action)) {
            event.preventDefault();
            event.stopPropagation();
        }
    }, true);

    setUpToolbar();
    renderFilters();
    sendSearch();
    if (filtersActive()) postMessage({ type: 'filter', value: state.filters });
    postMessage({ type: 'ready' });
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
