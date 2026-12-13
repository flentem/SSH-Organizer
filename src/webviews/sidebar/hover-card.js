// A hover card for sidebar rows, styled like VS Code's own hovers: name, connection
// details, group warning, note and link. One element is reused for every row; it appears
// after a short delay and never while dragging or while a menu or form is open.
// All content is inserted as text, never as HTML.
(function (sidebar) {
    'use strict';

    const { createElement } = window.WebviewDom;

    const SHOW_DELAY_MS = 500;
    const WARNING_LABELS = { caution: 'Caution', danger: 'Danger' };

    /**
     * @param {object} dependencies
     * @param {HTMLElement} dependencies.list
     * @param {() => boolean} dependencies.isBusy true while dragging or a menu or form is open
     * @param {(name: string) => string | undefined} [dependencies.tagColor] color of a defined tag
     */
    function createHoverCard({ list, isBusy, tagColor = () => undefined }) {
        const card = createElement('div', 'hover-card');
        card.setAttribute('role', 'tooltip');
        card.hidden = true;
        document.body.append(card);
        let timer;
        let currentRow = null;

        /** The connection line, e.g. `deploy@web.example.com:2222`. */
        function connectionText(target = {}) {
            if (!target.hostname) return '';
            return (target.user ? target.user + '@' : '') + target.hostname + (target.port && target.port !== 22 ? ':' + target.port : '');
        }

        /** "2 hours ago", "yesterday", "3 weeks ago". */
        function relativeTime(time) {
            const seconds = (time - Date.now()) / 1000;
            const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
            const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
            for (const [unit, size] of units) {
                if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
            }
            return 'just now';
        }

        function fill(row) {
            const title = createElement('div', 'hover-title', row.label);
            const parts = [title];
            if (row.type === 'host') {
                if (row.description) title.append(createElement('span', 'hover-alias', row.description));
                const connection = connectionText(row.target);
                if (connection) parts.push(createElement('div', 'hover-detail', connection));
                const facts = [];
                if (row.provider) facts.push(['Provider', row.provider]);
                if (row.sshOptions?.proxyJump) facts.push(['Jump host', row.sshOptions.proxyJump]);
                if (row.sshOptions?.identityFile) facts.push(['Key file', row.sshOptions.identityFile]);
                if (facts.length) {
                    const table = createElement('div', 'hover-facts');
                    for (const [name, value] of facts) table.append(createElement('span', 'hover-fact-name', name), createElement('span', '', value));
                    parts.push(table);
                }
                if (row.disabled) parts.push(createElement('div', 'hover-warning caution', 'Disabled: ssh and Remote - SSH do not see this host. Enable it from its menu.'));
                if (row.keyMissing) parts.push(createElement('div', 'hover-warning caution', 'The key file ' + row.keyMissing + ' is not on this computer. Set up SSH key… fixes it.'));
                const checked = [
                    Number.isFinite(row.reachableMs) ? row.reachableMs + ' ms' : '',
                    Number.isFinite(row.checkedAt) ? 'checked ' + relativeTime(row.checkedAt) : '',
                ].filter(Boolean).join(', ');
                const suffix = checked ? ' (' + checked + ')' : '';
                if (row.reachable === 'up') parts.push(createElement('div', 'hover-reachable', 'Reachable: the SSH port answers' + suffix));
                if (row.reachable === 'down') parts.push(createElement('div', 'hover-unreachable', 'Not reachable: no answer on the SSH port' + suffix));
                if (row.openWindow) parts.push(createElement('div', 'hover-open', 'Open in a VS Code window. Connecting switches to it.'));
                if (Number.isFinite(row.lastConnected)) parts.push(createElement('div', 'hover-time', 'Last connected ' + relativeTime(row.lastConnected)));
                if (row.missing) parts.push(createElement('div', 'hover-detail', 'Not in this computer\'s SSH configuration yet'));
            }
            if (row.type === 'folder') parts.push(createElement('div', 'hover-detail', 'Remote folder'));
            if (row.type === 'group' && row.hostCount) {
                const summary = [row.hostCount === 1 ? '1 host' : row.hostCount + ' hosts'];
                if (row.upCount) summary.push(row.upCount + ' up');
                if (row.downCount) summary.push(row.downCount + ' down');
                if (row.disabledCount) summary.push(row.disabledCount + ' disabled');
                parts.push(createElement('div', 'hover-time', summary.join(' · ')));
            }
            if (row.warning) {
                parts.push(createElement('div', 'hover-warning ' + row.warning,
                    WARNING_LABELS[row.warning] + ': windows connected to these hosts show a warning'));
            }
            if (row.tags?.length) {
                const tags = createElement('div', 'hover-tags');
                for (const tag of row.tags) {
                    const chip = createElement('span', 'hover-tag', '#' + tag);
                    const color = tagColor(tag);
                    if (color) {
                        const dot = createElement('span', 'tag-dot');
                        dot.style.backgroundColor = color;
                        chip.prepend(dot);
                    }
                    tags.append(chip);
                }
                parts.push(tags);
            }
            if (row.note) parts.push(createElement('div', 'hover-note', row.note));
            if (row.link) parts.push(createElement('div', 'hover-link', row.link));
            card.replaceChildren(...parts);
        }

        /** Below the row, or above it when there is no room; always inside the Webview. */
        function place(element) {
            const rect = element.getBoundingClientRect();
            card.style.left = '0px';
            card.style.top = '0px';
            const width = card.offsetWidth;
            const height = card.offsetHeight;
            const left = Math.max(4, Math.min(rect.left + 24, innerWidth - width - 4));
            const below = rect.bottom + 4;
            const top = below + height <= innerHeight - 4 ? below : Math.max(4, rect.top - height - 4);
            card.style.left = left + 'px';
            card.style.top = top + 'px';
        }

        function hide() {
            clearTimeout(timer);
            card.hidden = true;
            currentRow = null;
        }

        function scheduleShow(element) {
            clearTimeout(timer);
            timer = setTimeout(() => {
                if (isBusy() || !element.isConnected) return;
                fill(element.rowData);
                card.hidden = false;
                place(element);
            }, SHOW_DELAY_MS);
        }

        list.addEventListener('mouseover', (event) => {
            const element = event.target.closest?.('.row');
            if (element === currentRow) return;
            hide();
            if (!element) return;
            currentRow = element;
            if (element.rowData) scheduleShow(element);
        });
        list.addEventListener('mouseleave', hide);
        list.addEventListener('scroll', hide, { passive: true });
        document.addEventListener('mousedown', hide, true);
        document.addEventListener('keydown', hide, true);
        document.addEventListener('contextmenu', hide, true);
        window.addEventListener('blur', hide);

        return { hide };
    }

    sidebar.createHoverCard = createHoverCard;
})(window.SshOrganizerSidebar = window.SshOrganizerSidebar || {});
