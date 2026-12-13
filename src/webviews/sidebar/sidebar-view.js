'use strict';
// Extension-host side of the sidebar Webview.
//
// The Webview only ever refers to rows by their id. Every incoming message is checked
// against the rows that were last rendered and the actions each row type allows, so a
// compromised or buggy Webview cannot trigger arbitrary commands or act on unknown hosts.
const { buildSidebarRows, nodeId } = require('../../organization/tree');
const { renderWebviewHtml, webviewOptions } = require('../shared/webview-html');
const {
    ROW_ACTIONS,
    BULK_ROW_ACTIONS,
    MAX_BULK_ROWS,
    ROW_FORM_ACTIONS,
    TOOLBAR_FORM_ACTIONS,
    TOOLBAR_ACTIONS,
    rowSupportsAction,
} = require('./row-actions');

const VIEW_ID = 'sshOrganizer';
const MAX_SEARCH_LENGTH = 200;
const MAX_FILTER_CHIPS = 100;

/** Keep the filter chips the Webview sends: lists of short strings only. */
function cleanFilters(value) {
    const list = (entries) => (Array.isArray(entries)
        ? [...new Set(entries.filter((entry) => typeof entry === 'string' && entry.length <= 200))].slice(0, MAX_FILTER_CHIPS)
        : []);
    return { tags: list(value?.tags), providers: list(value?.providers), groups: list(value?.groups) };
}

/**
 * @typedef {object} SidebarHandlers
 * @property {(action: string, node?: object) => Promise<unknown>} runAction run an `sshOrganizer.<action>` command
 * @property {(action: string, node: object | undefined, value: unknown) => Promise<void>} submitForm
 * @property {(aliases: string[], target: object | null, placement?: { relativeTo: string, place: string }) => Promise<string | undefined>} moveHosts
 *   returns a created group id; `placement` positions the hosts in the custom order
 * @property {(sortOrder: string) => Promise<void>} setSort
 * @property {(groupId: string, placement: { position: string, targetId?: string }) => Promise<void>} moveGroup
 * @property {(action: string, nodes: object[], value: unknown) => Promise<void>} runBulk apply an action to several rows
 * @property {() => Promise<string | undefined>} pickIdentityFile let the user choose a private key file
 */

class SidebarViewProvider {
    /**
     * @param {typeof import('vscode')} vscode
     * @param {import('../../app').OrganizerApp} app
     * @param {SidebarHandlers} handlers
     */
    constructor(vscode, app, handlers) {
        this.vscode = vscode;
        this.app = app;
        this.handlers = handlers;
        /** @type {import('vscode').WebviewView | undefined} */
        this.view = undefined;
        /** Rows of the last render, by id. */
        this.nodesById = new Map();
        /** The filter chips chosen in the sidebar. */
        this.filters = cleanFilters();
        /** A form to open once the Webview is ready (from the Home page, for example). */
        this.pendingForm = undefined;
        /** True once the Webview's script has started. */
        this.ready = false;
    }

    /** Called by VS Code when the view becomes visible. */
    resolveWebviewView(webviewView) {
        this.view = webviewView;
        this.ready = false;
        webviewView.webview.options = webviewOptions(this.vscode);
        webviewView.webview.html = renderWebviewHtml(webviewView.webview, this.vscode, 'sidebar/sidebar.html');
        webviewView.webview.onDidReceiveMessage((message) => this.handleMessage(message));
        webviewView.onDidDispose(() => {
            if (this.view === webviewView) {
                this.view = undefined;
                this.ready = false;
            }
        });
        this.render();
    }

    post(message) {
        return this.view?.webview.postMessage(message);
    }

    /** Rebuild the rows and send them to the Webview. */
    render() {
        if (!this.view) return;
        const preferences = this.app.store.readPreferences();
        const { rows, nodesById, facets } = buildSidebarRows({
            organizer: this.app.store.readOrganizer(),
            catalog: this.app.catalog(),
            filter: this.app.searchText,
            preferences,
            recentHosts: this.app.store.readRecentHosts(),
            lastConnected: this.app.store.readLastConnected(),
            openAliases: new Set(this.app.openWindows ? this.app.openWindows.openWindows().keys() : []),
            reachability: (alias) => this.app.reachability?.statusOf(alias),
            reachabilityDetail: (alias) => this.app.reachability?.detailOf?.(alias),
            filters: this.filters,
        });
        this.nodesById = nodesById;
        this.post({
            type: 'data',
            rows,
            facets,
            rowActions: ROW_ACTIONS,
            bulkActions: BULK_ROW_ACTIONS,
            status: this.app.statusDetail(),
            settings: this.app.webviewState(),
        });
    }

    /** Open the "Add SSH host" form. */
    showNewHostForm() {
        this.post({ type: 'newHost' });
    }

    focusSearch() {
        this.post({ type: 'focus' });
    }

    /**
     * Open a host's form in the sidebar, e.g. "Edit" from the Home page. The view may still be
     * loading; the form then opens as soon as it is ready.
     */
    openHostForm(action, alias) {
        const id = nodeId({ type: 'host', host: alias });
        if (!ROW_FORM_ACTIONS.includes(action)) return;
        this.app.searchText = '';
        this.filters = cleanFilters();
        this.post({ type: 'query', q: '' });
        if (this.view && this.ready) {
            this.render();
            this.post({ type: 'openForm', action, id });
        } else {
            this.pendingForm = { action, id };
        }
    }

    clearSearch() {
        this.app.searchText = '';
        this.post({ type: 'query', q: '' });
        this.render();
    }

    /**
     * Handle a command from VS Code's native context menu on a row.
     * @param {string} action
     * @param {object} context the `data-vscode-context` of the row, supplied by VS Code
     * @param {string | null} [value] for color and warning commands
     */
    async runNativeMenuAction(action, context, value) {
        const fromThisView = this.view
            && context?.webview === VIEW_ID
            && context.webviewSection === 'sshOrganizerRow'
            && typeof context.sshOrganizerNode === 'string';
        if (!fromThisView) return;
        const node = this.nodesById.get(context.sshOrganizerNode);
        if (!node || context.sshOrganizerKind !== node.type || !rowSupportsAction(node, action)) return;

        if (action === 'runCommand' || action === 'startForward' || action === 'tags') {
            await this.handlers.runAction(action, node);
            return;
        }
        // Color and warning entries carry their value; "custom" color opens the HEX form.
        if ((action === 'color' && value !== 'custom') || action === 'warning' || action === 'icon') {
            await this.handlers.submitForm(action, node, value ?? null);
            return;
        }
        if (ROW_FORM_ACTIONS.includes(action)) {
            await this.post({ type: 'openForm', action, id: context.sshOrganizerNode });
            return;
        }
        await this.handlers.runAction(action, node);
    }

    handleMessage(message) {
        if (!message || typeof message !== 'object') return;
        switch (message.type) {
            case 'ready':
                this.ready = true;
                this.render();
                if (this.pendingForm) {
                    this.post({ type: 'openForm', ...this.pendingForm });
                    this.pendingForm = undefined;
                }
                break;
            case 'filter':
                this.filters = cleanFilters(message.value);
                this.render();
                break;
            case 'search':
                if (typeof message.q !== 'string') return;
                this.app.searchText = message.q.slice(0, MAX_SEARCH_LENGTH).toLowerCase();
                this.render();
                break;
            case 'action':
                this.handleAction(message);
                break;
            case 'form':
                this.handleForm(message);
                break;
            case 'move':
                this.handleMove(message);
                break;
            case 'bulk':
                this.handleBulk(message);
                break;
            case 'moveGroup':
                this.handleMoveGroup(message);
                break;
            case 'setSort':
                if (typeof message.value !== 'string') return;
                Promise.resolve().then(() => this.handlers.setSort(message.value)).catch(() => {});
                break;
            case 'pickIdentityFile':
                Promise.resolve()
                    .then(() => this.handlers.pickIdentityFile())
                    .then(
                        (path) => path && this.post({ type: 'identityFile', path }),
                        (error) => this.post({ type: 'formResult', ok: false, error: error.message }),
                    );
                break;
            default:
                break;
        }
    }

    handleAction({ action, id }) {
        const forRow = id !== undefined && id !== null;
        if (!forRow) {
            if (!TOOLBAR_ACTIONS.includes(action)) return;
            const running = Promise.resolve().then(() => this.handlers.runAction(action));
            if (action === 'refresh') {
                // The refresh button animates until the host answers, even after a failure.
                const done = () => this.post({ type: 'refreshResult' });
                running.then(done, done);
            }
            return;
        }
        const node = this.nodesById.get(id);
        if (rowSupportsAction(node, action)) this.handlers.runAction(action, node);
    }

    handleForm({ action, id, value }) {
        const forRow = id !== undefined && id !== null;
        const node = forRow ? this.nodesById.get(id) : undefined;
        const allowed = forRow
            ? ROW_FORM_ACTIONS.includes(action) && rowSupportsAction(node, action)
            : TOOLBAR_FORM_ACTIONS.includes(action);
        if (!allowed) return;
        Promise.resolve()
            .then(() => this.handlers.submitForm(action, node, value))
            .then(
                () => this.post({ type: 'formResult', ok: true }),
                (error) => this.post({ type: 'formResult', ok: false, error: error.message }),
            );
    }

    /** A group was dropped before, after or inside another group, or on the empty area. */
    handleMoveGroup({ group, target, position }) {
        const node = this.nodesById.get(group);
        if (node?.type !== 'group') return;
        let placement;
        if (position === 'root' && target === null) {
            placement = { position };
        } else {
            const targetNode = this.nodesById.get(target);
            if (targetNode?.type !== 'group' || !['before', 'after', 'inside'].includes(position)) return;
            placement = { position, targetId: targetNode.id };
        }
        Promise.resolve()
            .then(() => this.handlers.moveGroup(node.id, placement))
            .catch((error) => this.post({ type: 'formResult', ok: false, error: error.message }));
    }

    /**
     * An action for several selected rows. Every row must exist and support the action.
     * The answer is sent as a `formResult`, like a form.
     */
    handleBulk({ action, ids, value }) {
        if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_BULK_ROWS) return;
        const nodes = [...new Set(ids)].map((id) => (typeof id === 'string' ? this.nodesById.get(id) : undefined));
        const allowed = nodes.every((node) => node && (BULK_ROW_ACTIONS[node.type] || []).includes(action));
        if (!allowed) return;
        Promise.resolve()
            .then(() => this.handlers.runBulk(action, nodes, value))
            .then(
                () => this.post({ type: 'formResult', ok: true }),
                (error) => this.post({ type: 'formResult', ok: false, error: error.message }),
            );
    }

    /**
     * Hosts were dropped. `host` is the dragged row; `hosts` lists all rows when several
     * selected hosts were dragged. `destinationGroup` (null = top level) moves them; `target`
     * set to another host's row id creates a new group containing all of them.
     */
    handleMove(message) {
        const ids = Array.isArray(message.hosts) ? message.hosts : [message.host];
        if (ids.length < 1 || ids.length > MAX_BULK_ROWS || !ids.includes(message.host)) return;
        const sources = [...new Set(ids)].map((id) => (typeof id === 'string' ? this.nodesById.get(id) : undefined));
        if (!sources.every((node) => node?.type === 'host')) return;

        let target;
        if (Object.hasOwn(message, 'destinationGroup')) {
            const groupId = message.destinationGroup;
            if (groupId !== null && (typeof groupId !== 'string' || !this.app.store.readOrganizer().groups.some((group) => group.id === groupId))) return;
            target = groupId === null ? null : { type: 'group', id: groupId };
        } else if (message.target === null) {
            target = null;
        } else {
            const targetNode = this.nodesById.get(message.target);
            if (targetNode?.type === 'host' && sources.some((node) => node.host === targetNode.host)) return;
            if (targetNode?.type === 'host') target = { type: 'host', host: targetNode.host };
            else if (targetNode?.type === 'group') target = { type: 'group', id: targetNode.id };
            else return;
        }

        // Custom order: "before" or "after" another host.
        let placement;
        if (message.relativeTo !== undefined) {
            const relative = this.nodesById.get(message.relativeTo);
            if (relative?.type !== 'host' || !['before', 'after'].includes(message.place)) return;
            if (sources.some((node) => node.host === relative.host)) return;
            placement = { relativeTo: relative.host, place: message.place };
        }

        Promise.resolve()
            .then(() => this.handlers.moveHosts(sources.map((node) => node.host), target, placement))
            .then(
                (createdGroupId) => {
                    if (createdGroupId) this.post({ type: 'revealGroup', key: nodeId({ type: 'group', id: createdGroupId }) });
                },
                (error) => this.post({ type: 'formResult', ok: false, error: error.message }),
            );
    }
}

module.exports = { SidebarViewProvider, VIEW_ID };
