// SSH Organizer Home page: favorites, recent hosts and every group as cards.
//
// Messages to the extension host:
//   ready | host { alias, action } | addHost | checkStatus | openOnStartup { value } | settings
// Messages from the extension host:
//   state { state }
(function () {
    'use strict';

    const { createElement } = window.WebviewDom;
    const icons = window.SshOrganizerSidebar;
    const vscode = acquireVsCodeApi();
    const content = document.getElementById('content');
    const search = document.getElementById('search');
    const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');

    const saved = vscode.getState() || {};
    /** Section keys the user folded away. */
    const collapsed = new Set(saved.collapsed || []);
    /** 'up', 'down' or null: the banner's status filter. */
    let statusFilter = null;
    let model = null;

    function persist() {
        vscode.setState({ collapsed: [...collapsed] });
    }

    const post = (message) => vscode.postMessage(message);

    function hostAction(alias, action) {
        post({ type: 'host', alias, action });
    }

    function connect(card) {
        hostAction(card.alias, model.defaultWindow === 'new' ? 'open' : 'openCurrent');
    }

    // ---- Text helpers ----

    function addressOf(target = {}) {
        if (!target.hostname) return '';
        return (target.user ? target.user + '@' : '') + target.hostname + (target.port && target.port !== 22 ? ':' + target.port : '');
    }

    function relativeTime(time) {
        const seconds = (time - Date.now()) / 1000;
        const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
        const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
        for (const [unit, size] of units) {
            if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
        }
        return 'just now';
    }

    function tagColor(name) {
        const color = (model.tags || []).find((tag) => tag.name === name)?.color;
        return /^#[0-9a-f]{6}$/i.test(color || '') ? color : undefined;
    }

    // ---- Search ----

    function words() {
        return search.value.toLowerCase().split(/\s+/).filter(Boolean);
    }

    /** Every word must be found in the card's name, address, provider, tags or group. */
    function matches(card, groupName) {
        if (statusFilter && card.reachable !== statusFilter) return false;
        const text = [card.label, card.alias, card.description, addressOf(card.target), card.provider, groupName,
            ...card.tags.map((tag) => '#' + tag)].filter(Boolean).join(' ').toLowerCase();
        return words().every((word) => text.includes(word));
    }

    const filtering = () => words().length > 0 || statusFilter !== null;

    // ---- Rendering ----

    function iconButton(name, title, onClick) {
        const button = createElement('button');
        button.type = 'button';
        button.title = title;
        button.setAttribute('aria-label', title);
        button.append(icons.icon(name));
        button.onclick = (event) => {
            event.stopPropagation();
            onClick();
        };
        return button;
    }

    function cardIcon(card) {
        const wrapper = createElement('span', 'card-icon');
        const drawing = icons.icon(card.icon && icons.icons[card.icon] ? card.icon : 'host');
        const color = [card.ownColor, card.iconColor, card.color].find((value) => /^#[0-9a-f]{6}$/i.test(value || ''));
        if (color) drawing.style.color = color;
        wrapper.append(drawing);
        const status = card.reachable || (model.checkEnabled && !card.disabled ? 'unknown' : null);
        if (status) {
            const dot = createElement('span', 'status ' + status);
            dot.setAttribute('aria-label', { up: 'Reachable', down: 'Not reachable', unknown: 'Not checked' }[status]);
            wrapper.append(dot);
        }
        return wrapper;
    }

    function createCard(card, { groupName, showTime }) {
        const element = createElement('div', 'card' + (card.disabled ? ' disabled' : ''));
        element.tabIndex = 0;
        element.setAttribute('role', 'button');
        element.dataset.alias = card.alias;
        element.cardData = card;

        const title = createElement('div', 'card-title');
        title.append(cardIcon(card), createElement('span', 'name', card.label));
        if (card.favorite) {
            const star = icons.icon('star');
            star.classList.add('star');
            star.setAttribute('aria-label', 'Favorite');
            title.append(star);
        }
        const detail = [addressOf(card.target) || card.alias, card.provider, showTime && card.lastConnected ? relativeTime(card.lastConnected) : groupName,
            card.disabled ? 'disabled' : '', card.missing ? 'not on this computer yet' : ''].filter(Boolean).join(' · ');
        element.title = card.label + (detail ? '\n' + detail : '');
        const tags = createElement('div', 'card-tags');
        for (const tag of card.tags) {
            const chip = createElement('span', 'tag', '#' + tag);
            const color = tagColor(tag);
            if (color) {
                chip.style.color = color;
                chip.style.borderColor = color;
            }
            tags.append(chip);
        }

        const actions = createElement('div', 'card-actions');
        actions.append(
            iconButton('terminal', 'Open in terminal', () => hostAction(card.alias, 'openTerminal')),
            iconButton('connect', 'Connect in this window', () => hostAction(card.alias, 'openCurrent')),
            iconButton('open', 'Connect in a new window', () => hostAction(card.alias, 'open')),
        );
        if (card.hasCommands) actions.append(iconButton('play', 'Run a saved command', () => hostAction(card.alias, 'runCommand')));
        actions.append(
            iconButton('star', card.favorite ? 'Remove from favorites' : 'Add to favorites', () => hostAction(card.alias, 'favorite')),
            iconButton('edit', 'Edit', () => hostAction(card.alias, 'edit')),
        );

        element.append(title, createElement('div', 'card-detail', detail), tags, actions);
        // Clicking selects the card; whether it also connects follows the settings.
        element.onclick = (event) => {
            if (event.target.closest('button')) return;
            element.focus();
            if (model.clickToConnect === 'single') connect(card);
        };
        element.ondblclick = (event) => {
            if (!event.target.closest('button') && (model.clickToConnect || 'double') === 'double') connect(card);
        };
        return element;
    }

    function cardGrid(cards, options = {}) {
        const grid = createElement('div', 'cards');
        for (const card of cards) grid.append(createCard(card, options));
        return grid;
    }

    /** A section heading with a fold button, a count and an optional link on the right. */
    function sectionHead(key, title, count, extras = {}) {
        const head = createElement('div', 'section-head' + (collapsed.has(key) && !filtering() ? ' collapsed' : ''));
        const fold = createElement('button', 'fold');
        fold.type = 'button';
        fold.append(icons.icon('down'), document.createTextNode(title));
        fold.setAttribute('aria-expanded', String(!collapsed.has(key) || filtering()));
        fold.onclick = () => {
            if (collapsed.has(key)) collapsed.delete(key);
            else collapsed.add(key);
            persist();
            render();
        };
        if (extras.dotColor) {
            const dot = createElement('span', 'group-dot');
            dot.style.background = extras.dotColor;
            head.append(dot);
        }
        head.append(fold, createElement('span', 'count', String(count)));
        if (extras.down) head.append(createElement('span', 'down-count', '· ' + extras.down + ' down'));
        head.append(createElement('span', 'rule'));
        if (extras.link) {
            const link = createElement('button', 'link', extras.link.label);
            link.type = 'button';
            link.onclick = extras.link.run;
            head.append(link);
        }
        return head;
    }

    const isOpen = (key) => !collapsed.has(key) || filtering();

    /** Hosts of a group section, recursively, that match the search. */
    function countMatching(section) {
        return section.hosts.filter((card) => matches(card, section.name)).length + section.groups.reduce((total, group) => total + countMatching(group), 0);
    }

    function renderGroup(section, depth, parentName) {
        const name = parentName ? parentName + ' / ' + section.name : section.name;
        const visible = countMatching(section);
        if (filtering() && !visible) return null;
        const wrapper = createElement('div', depth ? 'subsection' : 'section');
        const key = 'group:' + section.id;
        if (depth === 0) {
            const color = /^#[0-9a-f]{6}$/i.test(section.color || '') ? section.color : undefined;
            wrapper.append(sectionHead(key, section.name, filtering() ? visible : section.hostCount, { dotColor: color, down: section.downCount }));
            if (!isOpen(key)) return wrapper;
        } else {
            const title = createElement('div', 'subsection-title', section.name);
            title.append(createElement('span', 'count', String(filtering() ? visible : section.hostCount)));
            wrapper.append(title);
        }
        const cards = section.hosts.filter((card) => matches(card, name));
        // The heading names the group; while searching, the card names it.
        if (cards.length) wrapper.append(cardGrid(cards, filtering() ? { groupName: name } : {}));
        for (const child of section.groups) {
            const element = renderGroup(child, depth + 1, name);
            if (element) wrapper.append(element);
        }
        return wrapper;
    }

    function renderCounters() {
        const counters = document.getElementById('counters');
        counters.replaceChildren();
        const { counts } = model;
        counters.append(createElement('span', 'counter', counts.hosts + (counts.hosts === 1 ? ' host' : ' hosts')
            + (counts.groups ? ' in ' + counts.groups + (counts.groups === 1 ? ' group' : ' groups') : '')));
        if (!model.checkEnabled) return;
        for (const [status, label] of [['up', counts.up + ' up'], ['down', counts.down + ' down']]) {
            const button = createElement('button', 'counter');
            button.type = 'button';
            button.setAttribute('aria-pressed', String(statusFilter === status));
            button.title = statusFilter === status ? 'Show all hosts' : 'Show only hosts that are ' + status;
            button.append(createElement('span', 'dot ' + status), document.createTextNode(label));
            button.onclick = () => {
                statusFilter = statusFilter === status ? null : status;
                render();
            };
            counters.append(button);
        }
    }

    function render() {
        if (!model) return;
        renderCounters();
        document.getElementById('openOnStartup').checked = model.openOnStartup;
        content.replaceChildren();

        const favorites = model.favorites.filter((card) => matches(card));
        if (favorites.length) {
            content.append(sectionHead('favorites', 'Favorites', favorites.length));
            if (isOpen('favorites')) content.append(cardGrid(favorites));
        }
        const recent = model.recent.filter((card) => matches(card));
        if (recent.length && !filtering()) {
            content.append(sectionHead('recent', 'Recent', recent.length));
            if (isOpen('recent')) content.append(cardGrid(recent, { showTime: true }));
        }
        for (const section of model.groups) {
            const element = renderGroup(section, 0, '');
            if (element) content.append(element);
        }
        const ungrouped = model.ungrouped.filter((card) => matches(card));
        if (ungrouped.length) {
            content.append(sectionHead('ungrouped', model.groups.length ? 'Other hosts' : 'Hosts', ungrouped.length));
            if (isOpen('ungrouped')) content.append(cardGrid(ungrouped));
        }
        if (!content.childElementCount) {
            content.append(createElement('p', 'empty', model.counts.hosts ? 'No host matches.' : 'No SSH hosts yet. Add one to get started.'));
        }
    }

    // ---- Keyboard ----

    const cards = () => [...content.querySelectorAll('.card')];

    function moveFocus(from, step) {
        const list = cards();
        const index = list.indexOf(from);
        const next = list[Math.max(0, Math.min(list.length - 1, (index < 0 ? -1 : index) + step))];
        next?.focus();
        next?.scrollIntoView({ block: 'nearest' });
    }

    /** Cards per row of the grid the focused card is in, for Up and Down. */
    function columns(card) {
        const grid = card?.parentElement;
        if (!grid) return 1;
        return getComputedStyle(grid).gridTemplateColumns.split(' ').length || 1;
    }

    document.addEventListener('keydown', (event) => {
        const card = event.target.closest?.('.card');
        const mod = event.ctrlKey || event.metaKey;
        if (event.target === search) {
            if (event.key === 'Escape') {
                search.value = '';
                statusFilter = null;
                render();
            } else if (event.key === 'Enter') {
                const first = cards()[0]?.cardData;
                if (first) {
                    if (mod) hostAction(first.alias, 'open');
                    else if (event.altKey) hostAction(first.alias, 'openTerminal');
                    else connect(first);
                }
            } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                cards()[0]?.focus();
            }
            return;
        }
        if (card) {
            const data = card.cardData;
            if (event.key === 'Enter') {
                event.preventDefault();
                if (mod) hostAction(data.alias, 'open');
                else if (event.altKey) hostAction(data.alias, 'openTerminal');
                else if (event.shiftKey) hostAction(data.alias, 'runCommand');
                else connect(data);
                return;
            }
            const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns(card), ArrowUp: -columns(card) };
            if (moves[event.key]) {
                event.preventDefault();
                moveFocus(card, moves[event.key]);
                return;
            }
        }
        if (event.key === '/' && event.target.tagName !== 'INPUT') {
            event.preventDefault();
            search.focus();
            return;
        }
        if (event.key === 'Escape') {
            search.value = '';
            statusFilter = null;
            render();
            search.focus();
            return;
        }
        // Typing anywhere searches.
        if (event.key.length === 1 && !mod && !event.altKey && event.target.tagName !== 'INPUT') {
            search.focus();
        }
    });

    search.oninput = render;
    document.getElementById('addHost').onclick = () => post({ type: 'addHost' });
    document.getElementById('checkStatus').onclick = () => post({ type: 'checkStatus' });
    document.getElementById('openOnStartup').onchange = (event) => post({ type: 'openOnStartup', value: event.target.checked });
    if (IS_MAC) document.getElementById('modKey').textContent = '⌘';

    window.addEventListener('message', (event) => {
        if (event.data?.type !== 'state') return;
        model = event.data.state;
        render();
    });
    search.focus();
    post({ type: 'ready' });
})();
