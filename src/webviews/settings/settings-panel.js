'use strict';
// Extension-host side of the full-size settings editor tab.
//
// Stored secrets are never sent to this Webview. Secret fields are posted to the host
// only when the user types a new value, and are cleared from the form after saving.
const { renderWebviewHtml, webviewOptions } = require('../shared/webview-html');

const PANEL_TYPE = 'sshOrganizerSettings';
const PANEL_TITLE = 'SSH Organizer — Settings';
const PAGES = ['general', 'appearance', 'menu', 'shortcuts', 'tags', 'sync', 'backups', 'drag', 'transfer', 'security', 'about'];

/** Commands the settings page may run; anything else is ignored. */
const ALLOWED_ACTIONS = new Set([
    'syncNow',
    'disableSync',
    'importTargets',
    'showConfig',
    'openWebsite',
    'openPublisherWebsite',
    'importHosts',
    'getStarted',
    'checkConfig',
    'rememberCurrent',
    'exportConfig',
    'importConfig',
    'restoreLocalBackup',
    'home',
    'whatsNew',
    'openKeybindings',
]);

/**
 * @typedef {object} SettingsHandlers
 * @property {() => object} getState state for the page (no secrets)
 * @property {() => string} getStatus
 * @property {(value: object) => Promise<{ message?: string } | void>} saveSync
 * @property {(value: object) => Promise<{ message?: string } | void>} testSync
 * @property {(value: object) => Promise<void>} savePreferences
 * @property {(value: object) => Promise<void>} saveDrag
 * @property {(value: object[]) => Promise<void>} saveTags
 * @property {(alias: unknown) => Promise<void>} addHost
 * @property {(action: string) => Promise<{ error?: string } | void>} runAction
 */

class SettingsPanel {
    /**
     * @param {typeof import('vscode')} vscode
     * @param {SettingsHandlers} handlers
     */
    constructor(vscode, handlers) {
        this.vscode = vscode;
        this.handlers = handlers;
        /** @type {import('vscode').WebviewPanel | undefined} */
        this.panel = undefined;
        this.ready = false;
        this.page = 'sync';
    }

    send(message) {
        if (this.panel && this.ready) this.panel.webview.postMessage(message);
    }

    /** Push the latest state to the page, if it is open. */
    update() {
        this.send({ type: 'state', settings: this.handlers.getState(), status: this.handlers.getStatus() });
    }

    /**
     * Open the settings tab, or reveal it if it is already open.
     * @param {string} [page] section to show
     */
    open(page = 'sync') {
        this.page = PAGES.includes(page) ? page : 'sync';
        if (this.panel) {
            this.panel.reveal();
            this.send({ type: 'navigate', page: this.page });
            return;
        }
        const { vscode } = this;
        this.panel = vscode.window.createWebviewPanel(PANEL_TYPE, PANEL_TITLE, vscode.ViewColumn.One, {
            ...webviewOptions(vscode),
            retainContextWhenHidden: true,
        });
        this.panel.webview.html = renderWebviewHtml(this.panel.webview, vscode, 'settings/settings.html');
        this.panel.onDidDispose(() => {
            this.panel = undefined;
            this.ready = false;
        });
        this.panel.webview.onDidReceiveMessage((message) => this.handleMessage(message));
    }

    sendResult(ok, message, extra = {}) {
        this.send({ type: 'result', ok, message, ...extra });
    }

    async handleMessage(message) {
        if (!message || typeof message !== 'object') return;
        try {
            switch (message.type) {
                case 'ready':
                    this.ready = true;
                    this.update();
                    this.send({ type: 'navigate', page: this.page });
                    return;
                case 'saveSync': {
                    const result = await this.handlers.saveSync(message.value);
                    this.update();
                    this.sendResult(true, result?.message || 'Settings saved.', { saved: true });
                    return;
                }
                case 'testSync': {
                    const result = await this.handlers.testSync(message.value);
                    this.sendResult(true, result?.message || 'Connection verified. Settings were not changed.');
                    return;
                }
                case 'savePreferences':
                    await this.handlers.savePreferences(message.value);
                    break;
                case 'saveDrag':
                    await this.handlers.saveDrag(message.value);
                    break;
                case 'saveTags':
                    await this.handlers.saveTags(message.value);
                    break;
                case 'addHost':
                    await this.handlers.addHost(message.value);
                    break;
                case 'action':
                    await this.runAction(message.action);
                    return;
                default:
                    return;
            }
            this.update();
            this.sendResult(true, 'Saved');
        } catch (error) {
            this.sendResult(false, error.message);
        }
    }

    async runAction(action) {
        if (!ALLOWED_ACTIONS.has(action)) return;
        if (action === 'disableSync') {
            const answer = await this.vscode.window.showWarningMessage(
                'Disable synchronization and remove stored sync credentials on this computer?',
                { modal: true },
                'Disable',
            );
            if (answer !== 'Disable') {
                this.sendResult(true, 'Cancelled');
                return;
            }
        }
        const result = await this.handlers.runAction(action);
        if (result?.error) throw new Error(result.error);
        this.update();
        this.sendResult(true, action === 'syncNow' ? this.handlers.getStatus() : 'Action finished', { refresh: action === 'disableSync' });
    }

    dispose() {
        this.panel?.dispose();
    }
}

module.exports = { SettingsPanel, PANEL_TYPE };
