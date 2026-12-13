'use strict';
// "What's new": after an update that brought features, a page lists them once, each with a
// button to try it. It is also available any time as SSH Organizer: What's New.
const { renderWebviewHtml, webviewOptions } = require('./webviews/shared/webview-html');

const PANEL_TYPE = 'sshOrganizerWhatsNew';

/**
 * New features per version, newest first. `command` runs an `sshOrganizer.<command>` (or a
 * VS Code command when it contains a dot); `page` opens that page of the settings.
 */
const RELEASES = Object.freeze([
    {
        version: '0.3.0',
        features: [
            { title: 'Icons and status at a glance', description: 'Hosts get an icon from their name (db-1 a database, bastion a shield) and show their address and provider (AWS, Hetzner, your LAN, ...) after the name. Choose an icon yourself with Icon in the host\'s menu.', button: 'Show the hosts', command: 'focus' },
            { title: 'Server status on every icon', description: 'Turn on the status check and every host gets a green or red dot; a group shows how many of its hosts are down.', button: 'Turn it on', page: 'general' },
            { title: 'Filter by tag, provider or group', description: 'The filter button under the search box shows chips with counts. Pick several: one row means any of them, rows together mean all.', button: 'Show the hosts', command: 'focus' },
            { title: 'Home page', description: 'Every host one click away, favorites and recent hosts first. It opens by itself in an empty window; turn that off on the page.', button: 'Open Home', command: 'home' },
            { title: 'Set up an SSH key in one step', description: 'Generate a key or pick one, add it to the host, and copy it to the server. Hosts whose key file is not on this computer get a warning sign.', button: 'Set up a key', command: 'setUpKey' },
            { title: 'Test connection', description: 'When a host will not connect, a checklist shows which step fails, with a button that fixes it.', button: 'Test a host', command: 'testConnection' },
            { title: 'Saved commands ask questions', description: 'Write {{service}} or {{lines:100}} in a command and you are asked for the value when it runs. Commands can run as root, and on several selected hosts at once.', button: 'Run a command', command: 'runCommand' },
            { title: 'Disable a host', description: 'Disable hides a host or a whole group from ssh and Remote - SSH without deleting it; Enable restores it exactly.', button: 'Show the hosts', command: 'focus' },
            { title: 'Keyboard shortcuts', description: 'F2 edits, Ctrl+D favorites, Delete deletes, Ctrl+Enter opens a new window, Alt+Enter a terminal. The menus show them, and so does Settings › Shortcuts.', button: 'See all shortcuts', page: 'shortcuts' },
        ],
    },
]);

/** Compare dotted versions: negative when a < b. */
function compareVersions(a, b) {
    const parse = (version) => String(version).split(/[.-]/).slice(0, 3).map((part) => Number.parseInt(part, 10) || 0);
    const [left, right] = [parse(a), parse(b)];
    for (let index = 0; index < 3; index++) {
        if (left[index] !== right[index]) return left[index] - right[index];
    }
    return 0;
}

/**
 * Releases newer than `since` up to and including `current`.
 * Without `since` (opened by hand), the releases up to `current`.
 */
function releasesBetween(since, current) {
    return RELEASES.filter((release) => compareVersions(release.version, current) <= 0
        && (!since || compareVersions(release.version, since) > 0));
}

class WhatsNewPanel {
    /**
     * @param {typeof import('vscode')} vscode
     * @param {{ run: (feature: object) => Promise<unknown> }} handlers
     */
    constructor(vscode, handlers) {
        this.vscode = vscode;
        this.handlers = handlers;
        this.panel = undefined;
        this.releases = [];
    }

    /** Show the features of `releases`; nothing happens when there are none. */
    open(releases) {
        if (!releases.length) return false;
        this.releases = releases;
        const { vscode } = this;
        if (this.panel) {
            this.panel.reveal();
            this.send();
            return true;
        }
        this.panel = vscode.window.createWebviewPanel(PANEL_TYPE, 'SSH Organizer — What\'s New', vscode.ViewColumn.One, webviewOptions(vscode));
        this.panel.webview.html = renderWebviewHtml(this.panel.webview, vscode, 'whats-new/whats-new.html');
        this.panel.onDidDispose(() => {
            this.panel = undefined;
        });
        this.panel.webview.onDidReceiveMessage((message) => this.handleMessage(message));
        return true;
    }

    send() {
        this.panel?.webview.postMessage({
            type: 'releases',
            releases: this.releases.map((release) => ({
                version: release.version,
                features: release.features.map(({ title, description, button }) => ({ title, description, button })),
            })),
        });
    }

    async handleMessage(message) {
        if (message?.type === 'ready') {
            this.send();
            return;
        }
        if (message?.type !== 'try') return;
        const feature = this.releases[message.release]?.features[message.feature];
        if (!feature) return;
        try {
            await this.handlers.run(feature);
        } catch (error) {
            this.vscode.window.showErrorMessage('SSH Organizer: ' + error.message);
        }
    }

    dispose() {
        this.panel?.dispose();
    }
}

module.exports = { WhatsNewPanel, RELEASES, releasesBetween, compareVersions, PANEL_TYPE };
