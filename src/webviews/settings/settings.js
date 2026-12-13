// Settings editor tab. Each section of the page has its own render function.
//
// Messages to the extension host:
//   ready | saveSync | testSync | savePreferences | saveDrag | addHost | action
// Messages from the extension host:
//   state { settings, status } | navigate { page } | result { ok, message, saved?, refresh? }
(function () {
    'use strict';

    const { createElement, createIcon } = window.WebviewDom;
    const vscode = acquireVsCodeApi();
    const main = document.getElementById('main');
    const nav = document.getElementById('nav');

    const ICONS = {
        menu: '<path d="M4 6h16M4 12h16M4 18h10"/>',
        tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
        trash: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15"/>',
        globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3"/>',
        disk: '<rect x="3" y="12" width="18" height="8" rx="2"/><path d="m3 13 3-9h12l3 9M7 16h1m4 0h5"/>',
        database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
        terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 8 4 4-4 4m7 0h3"/>',
        server: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.1M7 17.5h.1M12 6.5h5m-5 11h5"/>',
        github: '<path d="M9 19c-4 1-4-2-6-2m12 4v-3c0-1-.3-2-1-2 4-.5 6-2 6-6 0-1-.5-3-1-4 .2-1 .2-2 0-3-2 0-3 1-4 1a13 13 0 0 0-6 0C8 3 6 3 5 3c-.2 1-.2 2 0 3-1 1-1 3-1 4 0 4 2 5 6 6-1 0-1 1-1 2v3"/>',
        gear: '<circle cx="12" cy="12" r="3"/><path d="M10 2h4l1 3 2 1 3-1 2 4-2 2v2l2 2-2 4-3-1-2 1-1 3h-4l-1-3-2-1-3 1-2-4 2-2v-2L2 9l2-4 3 1 2-1z"/>',
        cloud: '<path d="M6 19a5 5 0 0 1-1-10 7 7 0 0 1 13-1 5 5 0 0 1 0 11z"/>',
        monitor: '<rect x="3" y="3" width="18" height="14" rx="2"/><path d="M12 17v4M7 21h10"/>',
        history: '<path d="M3 12a9 9 0 1 1 3 7M3 4v8h8M12 7v5l4 2"/>',
        drag: '<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
        transfer: '<path d="M5 7h15l-4-4M19 17H4l4 4M20 7l-4 4M4 17l4-4"/>',
        shield: '<path d="M12 2 3 6v6c0 5 5 8 9 10 4-2 9-5 9-10V6zM8 12l3 3 5-6"/>',
        info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v1"/>',
        folder: '<path d="M3 5h7l3 3h8v12H3z"/>',
        refresh: '<path d="M20 10a8 8 0 1 0-2 8m2-14v6h-6"/>',
        download: '<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
        keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
        home: '<path d="m3 11 9-7 9 7"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/>',
    };
    const icon = (name) => createIcon(ICONS, name, 'gear');

    const DEFAULT_PREFERENCES = {
        icon: 'monitor',
        density: 'compact',
        animations: true,
        defaultWindow: 'current',
        contextMenu: 'native',
        sortHosts: 'name',
        doubleClickToConnect: true,
        clickToConnect: 'double',
        favorites: true,
        showRecent: true,
        rememberFolders: true,
        inheritColors: true,
        expandGroups: true,
        showTooltips: true,
        showGuides: true,
        checkReachability: false,
        autoIcons: true,
        showDetails: true,
        homeOnStartup: 'emptyWindow',
        hiddenMenuItems: [],
    };

    const PAGES = [
        ['general', 'General', 'gear'],
        ['appearance', 'Appearance', 'gear'],
        ['menu', 'Context menu', 'menu'],
        ['shortcuts', 'Shortcuts', 'keyboard'],
        ['tags', 'Tags', 'tag'],
        ['sync', 'Cloud sync', 'cloud'],
        ['backups', 'Backups', 'history'],
        ['drag', 'Drag & drop', 'drag'],
        ['transfer', 'Import / export', 'transfer'],
        ['security', 'Security', 'shield'],
        ['about', 'About', 'info'],
    ];

    /** [id, name, description, icon]. The first three are shown as "simple setup". */
    const PROVIDERS = [
        ['local', 'Local only', 'No synchronization. Everything stays on this computer.', 'disk'],
        ['vscode', 'VS Code Settings Sync', 'Synchronize using your existing VS Code account.', 'cloud'],
        ['folder', 'Synced folder', 'Use OneDrive, Dropbox, Google Drive or another local folder.', 'folder'],
        ['s3', 'S3 compatible', 'Your bucket, your storage.', 'database'],
        ['sftp', 'SFTP', 'Use an existing SSH server.', 'terminal'],
        ['webdav', 'WebDAV', 'Connect to your WebDAV storage.', 'server'],
        ['gist', 'GitHub Gist', 'Store an encrypted snapshot in a secret gist.', 'github'],
    ];
    const SIMPLE_PROVIDER_COUNT = 3;
    /** Providers that cannot reject concurrent writes, so publishing is always manual. */
    const MANUAL_PUBLISH_PROVIDERS = ['folder', 'gist', 'sftp', 'vscode'];

    const BUSY_MESSAGES = {
        saveSync: 'Saving settings and synchronizing…',
        testSync: 'Testing connection and encryption…',
    };

    let settings = {};
    let statusText = '';
    let currentPage = 'sync';
    let busy = false;

    // ---- Messaging and feedback ----

    function setBusy(value) {
        for (const button of document.querySelectorAll('button')) button.disabled = value;
        main.setAttribute('aria-busy', String(value));
    }

    function showFeedback(text, isError = false) {
        const feedback = document.getElementById('feedback');
        if (!feedback) return;
        feedback.textContent = text;
        feedback.classList.toggle('error', isError);
    }

    /** Send a request; the page stays busy until the host answers with a `result`. */
    function post(message) {
        if (busy) return;
        busy = true;
        setBusy(true);
        showFeedback(BUSY_MESSAGES[message.type] || 'Working…');
        vscode.postMessage(message);
    }

    function runAction(action) {
        post({ type: 'action', action });
    }

    // ---- Building blocks ----

    function button(text, iconName, onClick, className = 'secondary') {
        const element = createElement('button', className);
        element.type = 'button';
        element.append(icon(iconName), document.createTextNode(text));
        element.onclick = onClick;
        return element;
    }

    function primaryButton(text, iconName, onClick) {
        return button(text, iconName, onClick, '');
    }

    function addHeading(title, description) {
        main.append(createElement('h2', '', title), createElement('p', 'muted', description));
    }

    function addSection(title) {
        const section = createElement('section', 'section');
        if (title) section.append(createElement('h3', '', title));
        main.append(section);
        return section;
    }

    function addField(parent, label, value, type = 'text', help = '') {
        const wrapper = createElement('label', '', label);
        const input = createElement('input');
        input.type = type;
        input.value = value ?? '';
        if (type === 'password') input.autocomplete = 'new-password';
        wrapper.append(input);
        if (help) wrapper.append(createElement('small', '', help));
        parent.append(wrapper);
        return input;
    }

    function addSelect(parent, label, value, options) {
        const wrapper = createElement('label', '', label);
        const select = createElement('select');
        for (const [optionValue, optionLabel] of options) {
            const option = createElement('option', '', optionLabel);
            option.value = optionValue;
            select.append(option);
        }
        select.value = value;
        wrapper.append(select);
        parent.append(wrapper);
        return select;
    }

    function addCheckbox(parent, label, checked, help = '') {
        const wrapper = createElement('label');
        const input = createElement('input');
        input.type = 'checkbox';
        input.checked = checked;
        wrapper.append(input, document.createTextNode(label));
        if (help) wrapper.append(createElement('small', '', help));
        parent.append(wrapper);
        return input;
    }

    function addActionRow(parent, title, description, actionButton) {
        const row = createElement('div', 'actionrow');
        const text = createElement('div');
        text.append(createElement('strong', '', title), createElement('p', 'muted', description));
        row.append(text, actionButton);
        parent.append(row);
    }

    function addNote(parent, text) {
        parent.append(createElement('p', 'note', text));
    }

    function preferences() {
        return settings.preferences || {};
    }

    function savePreferences(changes) {
        post({ type: 'savePreferences', value: { ...DEFAULT_PREFERENCES, ...preferences(), ...changes } });
    }

    // ---- Pages ----

    function renderSyncPage() {
        addHeading('Synchronization', 'Choose your own storage. No organizer cloud account is required.');

        const overview = addSection('Connection status');
        overview.append(createElement('div', 'status', statusText), button('Sync now', 'refresh', () => runAction('syncNow')));

        const storage = addSection('Storage provider');
        const picker = createElement('div', 'provider-picker');
        storage.append(picker);
        const fieldsContainer = createElement('div', 'provider-fields');
        let selectedProvider = settings.provider || 'local';
        let readFormValue = () => ({ provider: selectedProvider });
        const cards = [];

        function selectProvider(id) {
            if (selectedProvider === id) return;
            selectedProvider = id;
            for (const card of cards) card.setAttribute('aria-pressed', String(card.dataset.provider === id));
            renderProviderFields();
        }

        function addProviderCards(title, providers, advanced) {
            picker.append(createElement('div', 'provider-label', title));
            const grid = createElement('div', advanced ? 'provider-grid advanced' : 'provider-grid');
            grid.setAttribute('role', 'group');
            grid.setAttribute('aria-label', title);
            for (const [id, name, description, iconName] of providers) {
                const card = createElement('button', 'provider-card');
                card.type = 'button';
                card.dataset.provider = id;
                card.setAttribute('aria-pressed', String(selectedProvider === id));
                const copy = createElement('span', 'provider-copy');
                copy.append(createElement('strong', '', name), createElement('span', 'provider-description', description));
                card.append(icon(iconName), copy, createElement('span', 'provider-radio'));
                card.onclick = () => selectProvider(id);
                cards.push(card);
                grid.append(card);
            }
            picker.append(grid);
        }

        function renderProviderFields() {
            fieldsContainer.replaceChildren();
            const provider = selectedProvider;
            // Show saved (non-secret) values only for the provider that is configured.
            const saved = provider === settings.provider ? settings.storageConfig || {} : {};
            const inputs = {};
            const add = (key, label, initial = '', type = 'text', help = '') => {
                inputs[key] = addField(fieldsContainer, label, initial, type, help);
            };

            if (provider === 'local') {
                addNote(fieldsContainer, 'No synchronization. Your local configuration is retained.');
            } else {
                if (provider === 'vscode') {
                    addNote(fieldsContainer, 'Enable Settings Sync in VS Code and sign into the same account on each computer. Publish using Sync now; Microsoft handles delivery.');
                }
                if (provider === 'folder') {
                    add('folder', 'Existing absolute folder path', saved.folder, 'text', 'Choose a folder managed by your preferred cloud desktop app.');
                }
                if (provider === 'webdav') {
                    add('url', 'Full HTTPS file URL', saved.url, 'url');
                    add('username', 'Username', saved.username);
                    add('secret', 'WebDAV password', '', 'password');
                }
                if (provider === 'gist') {
                    add('gistId', 'Existing secret gist ID', saved.gistId, 'text', 'Create an unlisted gist in GitHub first.');
                    add('secret', 'GitHub token with gist access', '', 'password');
                }
                if (provider === 'sftp') {
                    add('host', 'SSH host alias', saved.host);
                    add('remotePath', 'Absolute remote file path', saved.remotePath, 'text', 'Requires OpenSSH sftp, trusted host key and noninteractive SSH authentication.');
                }
                if (provider === 's3') {
                    add('endpoint', 'HTTPS S3 endpoint', saved.endpoint || 'https://s3.amazonaws.com', 'url');
                    add('region', 'Region', saved.region || 'us-east-1');
                    add('bucket', 'Bucket', saved.bucket);
                    add('object', 'Object key', saved.object || 'ssh-organizer/configuration.enc.json');
                    add('access', 'Access key ID', saved.access);
                    add('secret', 'Secret access key', '', 'password');
                }
                add('passphrase', 'Master key', '', 'password', 'Same private encryption key on every computer. Leave blank to retain existing key for this storage location.');
                add('interval', 'Check interval (seconds)', settings.interval ?? 300, 'number', '0 disables periodic checks.');
                if (MANUAL_PUBLISH_PROVIDERS.includes(provider)) {
                    addNote(fieldsContainer, 'Publishing requires Sync now; incoming changes are checked periodically. This provider cannot guarantee atomic conflict protection.');
                }
            }

            readFormValue = () => {
                const value = { provider };
                for (const [key, input] of Object.entries(inputs)) value[key] = key === 'interval' ? Number(input.value) : input.value;
                return value;
            };
        }

        addProviderCards('Simple setup', PROVIDERS.slice(0, SIMPLE_PROVIDER_COUNT), false);
        addProviderCards('Advanced storage', PROVIDERS.slice(SIMPLE_PROVIDER_COUNT), true);
        storage.append(fieldsContainer);
        renderProviderFields();

        const controls = createElement('div', 'buttons');
        controls.append(
            primaryButton('Save changes', 'gear', () => post({ type: 'saveSync', value: readFormValue() })),
            button('Test connection', 'cloud', () => post({ type: 'testSync', value: readFormValue() })),
        );
        storage.append(controls);

        const feedback = createElement('div', 'status operation-feedback');
        feedback.id = 'feedback';
        feedback.setAttribute('role', 'status');
        feedback.setAttribute('aria-live', 'polite');
        storage.append(feedback);

        addActionRow(addSection('Disconnect'), 'Disable sync', 'Retain local configuration and remove local sync credentials.',
            button('Disable sync', 'cloud', () => runAction('disableSync'), 'danger'));
    }

    function renderAppearancePage() {
        addHeading('Appearance', 'Customize the connection list on this computer.');
        const current = preferences();
        const section = addSection('Connection list');
        const iconSelect = addSelect(section, 'Default host icon', current.icon || 'monitor', [['monitor', 'Monitor'], ['server', 'Server'], ['terminal', 'Terminal']]);
        const density = addSelect(section, 'List density', current.density || 'compact', [['compact', 'Compact'], ['comfortable', 'Comfortable']]);
        const sortHosts = addSelect(section, 'Sort hosts by', current.sortHosts || 'name', [
            ['name', 'Name (A–Z)'],
            ['newest', 'Newest first'],
            ['oldest', 'Oldest first'],
            ['custom', 'Custom order (drag hosts to reorder)'],
        ]);
        const autoIcons = addCheckbox(section, 'Choose host icons from their names', current.autoIcons !== false,
            'For example a database for "db-1" and a shield for "bastion". A host\'s own icon (Icon in its menu) always wins.');
        const showDetails = addCheckbox(section, 'Show address, provider and tags after host names', current.showDetails !== false,
            'For example "deploy@203.0.113.21 · Hetzner · #prod". The provider is recognized from the address, without any lookup.');
        const animations = addCheckbox(section, 'Enable interface animations', current.animations !== false);
        const inheritColors = addCheckbox(section, 'Inherit parent group colors', current.inheritColors !== false);
        section.append(primaryButton('Save changes', 'gear', () => savePreferences({
            icon: iconSelect.value,
            density: density.value,
            sortHosts: sortHosts.value,
            autoIcons: autoIcons.checked,
            showDetails: showDetails.checked,
            animations: animations.checked,
            inheritColors: inheritColors.checked,
        })));
    }

    function renderGeneralPage() {
        addHeading('General', 'Manage your SSH organizer and local configuration.');

        const overview = addSection('Overview');
        const stats = createElement('div', 'stats');
        for (const [key, label] of [['hosts', 'Connections'], ['groups', 'Groups'], ['folders', 'Remote folders']]) {
            const stat = createElement('div');
            stat.append(createElement('strong', '', String(settings.counts?.[key] || 0)), createElement('span', 'muted', label));
            stats.append(stat);
        }
        overview.append(stats);

        const current = preferences();
        const connection = addSection('Connection preferences');
        const defaultWindow = addSelect(connection, 'Default host connection', current.defaultWindow || 'current', [['current', 'Current window'], ['new', 'New window']]);
        const clickToConnect = addSelect(connection, 'Connect to a host with', current.clickToConnect || (current.doubleClickToConnect === false ? 'never' : 'double'), [
            ['double', 'Double-click (a single click selects)'],
            ['single', 'Single click'],
            ['never', 'Only Enter and the connect buttons'],
        ]);
        addNote(connection, 'Applies to the sidebar and the Home page. Remote folders open the same way.');
        const favorites = addCheckbox(connection, 'Show Favorites section', current.favorites !== false);
        const showRecent = addCheckbox(connection, 'Show Recent section', current.showRecent !== false,
            'The hosts you connected to last. Kept on this computer only.');
        const rememberFolders = addCheckbox(connection, 'Automatically remember opened remote folders', current.rememberFolders !== false);
        const expandGroups = addCheckbox(connection, 'Expand newly created groups', current.expandGroups !== false);
        const checkReachability = addCheckbox(connection, 'Check whether servers are reachable', current.checkReachability === true,
            'Every minute, tries to open a connection to each server\'s SSH port (without logging in). Hosts get a green or red dot, groups show how many hosts are down. Off by default because it connects to your servers.');
        const homeOnStartup = addCheckbox(connection, 'Open the Home page in a window with nothing open', current.homeOnStartup !== 'never',
            'A page with every host one click away. It never opens by itself in a window that has a folder, a file or a connection.');
        connection.append(primaryButton('Save preferences', 'gear', () => savePreferences({
            homeOnStartup: homeOnStartup.checked ? 'emptyWindow' : 'never',
            defaultWindow: defaultWindow.value,
            clickToConnect: clickToConnect.value,
            favorites: favorites.checked,
            showRecent: showRecent.checked,
            rememberFolders: rememberFolders.checked,
            expandGroups: expandGroups.checked,
            checkReachability: checkReachability.checked,
        })));

        addActionRow(addSection('Home page'), 'SSH Home', 'Favorites, recent hosts and every group as cards, with search and the status of each server.',
            button('Open Home', 'home', () => runAction('home')));

        const sshConfig = addSection('SSH configuration');
        addActionRow(sshConfig, 'Open SSH configuration', 'Edit your existing OpenSSH configuration.',
            button('Open config', 'folder', () => runAction('showConfig')));
        addActionRow(sshConfig, 'Check SSH configuration', 'Finds unsafe permissions, duplicate hosts, missing key files and Include files, and settings under Host * that override your hosts.',
            button('Check', 'shield', () => runAction('checkConfig')));
        addActionRow(sshConfig, 'Remember current remote folder', 'Save a shortcut to the remote folder currently open.',
            button('Remember', 'folder', () => runAction('rememberCurrent')));
        const alias = addField(sshConfig, 'Add existing SSH alias', '', 'text', 'Adds an organizer entry without modifying SSH configuration.');
        sshConfig.append(button('Add alias', 'monitor', () => post({ type: 'addHost', value: alias.value })));
    }

    function renderMenuPage() {
        addHeading('Context menu', 'Choose which menu opens on right-click, and hide the items you never use.');
        const current = preferences();
        const style = addSection('Menu style');
        const contextMenu = addSelect(style, 'Right-click opens', current.contextMenu || 'native', [
            ['native', 'VS Code menu (can extend beyond the sidebar)'],
            ['custom', 'SSH Organizer menu (with icons, inside the sidebar)'],
        ]);
        addNote(style, 'Alt+right-click opens the other menu. Several selected rows always use the SSH Organizer menu.');

        // One checklist per kind of row, following the menu's own sections and submenus.
        const hidden = new Set(current.hiddenMenuItems || []);
        const checkboxes = [];
        const layout = settings.menuLayout || {};
        for (const [type, title] of [['host', 'Host menu'], ['folder', 'Folder menu'], ['group', 'Group menu'], ['recent', 'Recent section']]) {
            if (!layout[type]) continue;
            const section = addSection(title);
            const list = createElement('div', 'menu-items');
            section.append(list);
            for (const entries of layout[type]) {
                const group = createElement('div', 'menu-item-group');
                for (const entry of entries) {
                    const items = Array.isArray(entry) ? [[...entry, '']] : entry.items.map(([action, label]) => [action, label, entry.label + ' › ']);
                    for (const [action, label, prefix] of items) {
                        const key = type + '.' + action;
                        const checkbox = addCheckbox(group, prefix + label, !hidden.has(key));
                        checkboxes.push([key, checkbox]);
                    }
                }
                list.append(group);
            }
        }

        const save = addSection();
        save.append(primaryButton('Save menu', 'gear', () => savePreferences({
            contextMenu: contextMenu.value,
            hiddenMenuItems: checkboxes.filter(([, checkbox]) => !checkbox.checked).map(([key]) => key),
        })));
        save.append(button('Show all items', 'menu', () => {
            for (const [, checkbox] of checkboxes) checkbox.checked = true;
        }));
    }

    function renderShortcutsPage() {
        addHeading('Shortcuts', 'Click the host list once, then use these keys. The menus show them too.');
        const isMac = /Mac|iPhone|iPad/.test(navigator.platform || '');
        const format = (keys) => (isMac
            ? keys.split('+').map((part) => ({ Mod: '⌘', Shift: '⇧', Alt: '⌥', Enter: '↩', Delete: '⌘⌫' })[part] || part).join('')
            : keys.replace('Mod', 'Ctrl'));
        const section = addSection('Host list');
        const table = createElement('table', 'shortcut-table');
        for (const [keys, description] of settings.shortcuts || []) {
            const row = createElement('tr');
            const key = createElement('td');
            key.append(createElement('kbd', '', format(keys)));
            row.append(key, createElement('td', '', description));
            table.append(row);
        }
        section.append(table);
        addNote(section, 'Ctrl+Shift+D (duplicate) and Ctrl+Alt+S (Quick Connect) are VS Code keybindings and can be changed there.');
        section.append(button('Customize in VS Code…', 'keyboard', () => runAction('openKeybindings')));
    }

    /** Colors offered for new tags, in turn. */
    const TAG_COLORS = ['#60a5fa', '#4ade80', '#facc15', '#fb923c', '#f87171', '#c084fc', '#f472b6', '#22d3ee', '#94a3b8'];

    function renderTagsPage() {
        addHeading('Tags', 'Colored labels for hosts, across groups. Right-click a host and choose Tags to add them, and use the tag button in the sidebar to filter.');
        const usage = settings.tagUsage || {};
        const section = addSection('Your tags');
        const list = createElement('div', 'tag-list');
        section.append(list);

        function addRow(tag = {}) {
            const row = createElement('div', 'tag-row');
            row.dataset.previous = tag.name || '';
            const color = createElement('input');
            color.type = 'color';
            color.value = tag.color || TAG_COLORS[list.children.length % TAG_COLORS.length];
            color.setAttribute('aria-label', 'Tag color');
            const name = createElement('input');
            name.type = 'text';
            name.value = tag.name || '';
            name.placeholder = 'php8, wordpress, client:acme';
            name.setAttribute('aria-label', 'Tag name');
            const count = createElement('span', 'muted tag-count', tag.name ? (usage[tag.name] || 0) + ' hosts' : 'new');
            const remove = createElement('button', 'secondary icon-only');
            remove.type = 'button';
            remove.title = 'Remove tag';
            remove.setAttribute('aria-label', 'Remove tag');
            remove.append(icon('trash'));
            remove.onclick = () => row.remove();
            row.append(color, name, count, remove);
            list.append(row);
            return name;
        }

        for (const tag of settings.tags || []) addRow(tag);
        const addButton = button('Add tag', 'tag', () => addRow().focus());
        section.append(addButton);
        addNote(section, 'Renaming a tag renames it on every host. Removing a tag removes it from its hosts.');

        // Tags typed on hosts that have no color yet.
        const defined = new Set((settings.tags || []).map((tag) => tag.name));
        const undefinedTags = Object.keys(usage).filter((name) => !defined.has(name)).sort();
        if (undefinedTags.length) {
            const other = addSection('Tags without a color');
            for (const name of undefinedTags) {
                addActionRow(other, '#' + name, usage[name] + ' hosts', button('Give it a color', 'tag', () => {
                    addRow({ name }).closest('.tag-row').dataset.previous = name;
                }));
            }
        }

        section.append(primaryButton('Save tags', 'gear', () => post({
            type: 'saveTags',
            value: [...list.querySelectorAll('.tag-row')].map((row) => ({
                name: row.querySelector('input[type=text]').value,
                color: row.querySelector('input[type=color]').value,
                ...(row.dataset.previous ? { previous: row.dataset.previous } : {}),
            })),
        })));
    }

    function renderDragPage() {
        addHeading('Drag & drop', 'Control how connections are grouped.');
        const grouping = addSection('Grouping');
        const allowGrouping = addCheckbox(grouping, 'Enable host-on-host grouping', settings.drag?.grouping !== false, 'Drop on the green folder-plus icon to create a group.');
        const dissolve = addCheckbox(grouping, 'Dissolve unnamed groups with one remaining host', settings.drag?.dissolve !== false, 'Manually named groups are preserved.');
        grouping.append(primaryButton('Save grouping settings', 'gear', () => post({
            type: 'saveDrag',
            value: { grouping: allowGrouping.checked, dissolve: dissolve.checked },
        })));

        const current = preferences();
        const visual = addSection('Visual feedback');
        const tooltips = addCheckbox(visual, 'Show drag tooltips', current.showTooltips !== false);
        const guides = addCheckbox(visual, 'Show indentation guides', current.showGuides !== false);
        visual.append(primaryButton('Save visual settings', 'gear', () => savePreferences({
            showTooltips: tooltips.checked,
            showGuides: guides.checked,
        })));
    }

    function renderBackupsPage() {
        addHeading('Backups', 'Recover your previous local configuration.');
        addActionRow(addSection('Local recovery'), 'Restore local backup', 'Recover the previous local snapshot.',
            button('Restore local backup', 'history', () => runAction('restoreLocalBackup')));
    }

    function renderTransferPage() {
        addHeading('Import / export', 'Manage portable configuration files and missing connections.');
        const files = addSection('Configuration files');
        addActionRow(files, 'Export JSON', 'Creates an unencrypted local file. Keep it private.',
            button('Export', 'download', () => runAction('exportConfig')));
        addActionRow(files, 'Import JSON', 'Replace local organizer data after confirmation.',
            button('Import', 'transfer', () => runAction('importConfig')));
        addActionRow(addSection('Other SSH tools'), 'Import from PuTTY, MobaXterm or an SSH config file',
            'Adds hostname, user and port of the sessions you choose. Passwords are never imported.',
            button('Import hosts', 'transfer', () => runAction('importHosts')));
        addActionRow(addSection('SSH hosts'), 'Import missing SSH hosts',
            String(settings.missing?.length || 0) + ' cloud aliases are not present in your local SSH config.',
            button('Review hosts', 'cloud', () => runAction('importTargets')));
    }

    function renderSecurityPage() {
        addHeading('Security', 'How your data and credentials are handled.');
        const section = addSection('Encryption & credentials');
        section.append(
            createElement('p', '', 'Cloud snapshots use AES-256-GCM encryption with scrypt key derivation.'),
            createElement('p', '', 'Storage credentials and the master key are kept in VS Code SecretStorage. Stored credentials are never sent back to this settings page.'),
            createElement('p', '', 'SSH private keys and passwords are not synchronized.'),
            createElement('p', '', 'Organizer data on this computer and exported JSON files are not encrypted.'),
        );
        addNote(section, 'Losing your master key may make encrypted backups unrecoverable.');
        section.append(button('Manage sync credentials', 'cloud', () => navigate('sync')));
    }

    function renderAboutPage() {
        addHeading('About', 'Keep your SSH hosts organized in VS Code.');

        const brand = createElement('div', 'about-brand');
        const logo = document.getElementById('logo').cloneNode();
        logo.removeAttribute('id');
        logo.className = 'about-logo';
        logo.width = 72;
        logo.height = 72;
        const name = createElement('div');
        const credits = createElement('span', 'muted', (settings.version ? 'Version ' + settings.version + ' · ' : '') + 'by ');
        const publisher = createElement('a', 'link', 'Flentem B.V.');
        publisher.href = '#';
        publisher.title = 'flentem.com';
        publisher.onclick = (event) => {
            event.preventDefault();
            runAction('openPublisherWebsite');
        };
        credits.append(publisher);
        name.append(createElement('strong', '', 'SSH Organizer'), credits);
        brand.append(logo, name);
        main.append(brand);

        const links = addSection('Help');
        addActionRow(links, 'Getting started', 'A short tour of adding hosts, groups, Quick Connect, import and sync.',
            button('Get started', 'info', () => runAction('getStarted')));
        addActionRow(links, 'What\'s new', 'The features of this version, each with a button to try it.',
            button('What\'s new', 'info', () => runAction('whatsNew')));
        addActionRow(links, 'sshorganizer.com', 'Documentation, news and support.',
            button('Visit website', 'globe', () => runAction('openWebsite')));

        const section = addSection('How it works');
        section.append(
            createElement('p', '', 'Offline-first SSH organization with optional encrypted bring-your-own-storage synchronization.'),
            createElement('p', '', 'SSH connections are handled by Microsoft Remote - SSH.'),
            createElement('p', '', 'No telemetry or third-party runtime dependencies.'),
        );
    }

    const PAGE_RENDERERS = {
        general: renderGeneralPage,
        appearance: renderAppearancePage,
        sync: renderSyncPage,
        backups: renderBackupsPage,
        drag: renderDragPage,
        tags: renderTagsPage,
        menu: renderMenuPage,
        shortcuts: renderShortcutsPage,
        transfer: renderTransferPage,
        security: renderSecurityPage,
        about: renderAboutPage,
    };

    function renderNavigation() {
        nav.replaceChildren();
        for (const [id, title, iconName] of PAGES) {
            const tab = button(title, iconName, () => navigate(id), id === currentPage ? 'active' : '');
            if (id === currentPage) tab.setAttribute('aria-current', 'page');
            nav.append(tab);
        }
    }

    function render() {
        renderNavigation();
        main.replaceChildren();
        PAGE_RENDERERS[currentPage]();
        // Pages without their own feedback area get one below the heading.
        if (!document.getElementById('feedback')) {
            const feedback = createElement('div', 'status');
            feedback.id = 'feedback';
            feedback.setAttribute('role', 'status');
            main.insertBefore(feedback, main.children[2] || null);
        }
    }

    function navigate(page) {
        if (busy || !Object.hasOwn(PAGE_RENDERERS, page)) return;
        currentPage = page;
        render();
    }

    // ---- Events ----

    function handleResult(message) {
        busy = false;
        if (message.refresh) render();
        setBusy(false);
        showFeedback(message.message, !message.ok);
        // Never keep typed secrets in the page after they were saved.
        if (message.ok && (message.saved || message.message === 'Saved')) {
            for (const input of main.querySelectorAll('input[type=password]')) input.value = '';
        }
    }

    window.addEventListener('message', (event) => {
        const message = event.data;
        if (message?.type === 'state') {
            const firstState = !Object.keys(settings).length;
            settings = message.settings;
            statusText = message.status;
            if (firstState) {
                render();
            } else if (currentPage === 'sync') {
                // Keep typed values: only refresh the status line.
                const status = main.querySelector('.section .status');
                if (status) status.textContent = statusText;
            }
        } else if (message?.type === 'navigate') {
            navigate(message.page);
        } else if (message?.type === 'result') {
            handleResult(message);
        }
    });

    render();
    vscode.postMessage({ type: 'ready' });
})();
