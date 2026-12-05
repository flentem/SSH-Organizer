'use strict';
// Opening connections through Microsoft Remote - SSH, plus view-related commands.
const grouping = require('../organization/grouping');
const { isValidHostAlias, hostAliasFromRemoteUri, REMOTE_AUTHORITY_PREFIX } = require('../ssh/hosts');
const { registerCommand, executeCommand, pickHost } = require('./command-helpers');
const { homepage } = require('../../package.json');

const REMOTE_SSH_EXTENSION_ID = 'ms-vscode-remote.remote-ssh';

/**
 * Open a host (or one of its saved folders) in the current or a new window.
 * Remote - SSH performs the connection and authentication.
 */
async function connect(vscode, app, node, newWindow) {
    const alias = await pickHost(vscode, app, node);
    if (!alias || !isValidHostAlias(alias)) return;
    if (!vscode.extensions.getExtension(REMOTE_SSH_EXTENSION_ID)) throw new Error('Install Microsoft Remote - SSH first.');
    if (!app.sshConfig.hasAlias(alias) && app.store.readRemoteTargets()[alias]) {
        throw new Error('Import Missing SSH Hosts first, then configure your local SSH authentication.');
    }
    const authority = REMOTE_AUTHORITY_PREFIX + alias;
    // Recorded first: connecting in the current window reloads it.
    await app.recordRecentHost(alias);
    if (node?.folder) {
        const folderUri = vscode.Uri.from({ scheme: 'vscode-remote', authority, path: node.folder });
        await vscode.commands.executeCommand('vscode.openFolder', folderUri, { forceNewWindow: newWindow });
    } else {
        await vscode.commands.executeCommand('vscode.newWindow', { remoteAuthority: authority, reuseWindow: !newWindow });
    }
}

/**
 * Save the folder open in this remote window as a shortcut of its host.
 * Only the path is recorded; folder contents are never read.
 * @returns {Promise<boolean>} whether a remote SSH folder is open
 */
async function rememberCurrentFolder(vscode, app) {
    const uri = vscode.workspace.workspaceFolders?.[0]?.uri;
    const alias = hostAliasFromRemoteUri(uri);
    if (!alias) return false;
    const known = app.store.readOrganizer().hosts[alias]?.folders || [];
    if (!known.includes(uri.path)) {
        await app.updateOrganizer((organizer) => grouping.addRemoteFolder(organizer, alias, uri.path));
    }
    return true;
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 * @param {import('../webviews/sidebar/sidebar-view').SidebarViewProvider} sidebar
 */
function registerConnectionCommands(vscode, context, app, sidebar) {
    const register = (name, handler) => registerCommand(vscode, context, name, handler);

    register('open', (node) => connect(vscode, app, node, true));
    register('openCurrent', (node) => connect(vscode, app, node, false));

    register('rememberCurrent', async () => {
        const uri = vscode.workspace.workspaceFolders?.[0]?.uri;
        if (uri?.scheme !== 'vscode-remote' || !uri.authority.startsWith(REMOTE_AUTHORITY_PREFIX)) {
            throw new Error('Open a remote SSH folder first.');
        }
        if (!await rememberCurrentFolder(vscode, app)) throw new Error('Unsupported SSH authority');
    });

    register('clearRecent', async () => {
        await app.store.clearRecentHosts();
        app.notifyChanged();
    });

    register('showConfig', () => vscode.commands.executeCommand('opensshremotes.openConfigFile'));

    register('openWebsite', () => vscode.env.openExternal(vscode.Uri.parse(homepage)));

    register('refresh', () => {
        app.reloadSshConfig();
        app.sync.schedule();
        if (app.sshConfig.warnings.length) vscode.window.showWarningMessage(app.sshConfig.warnings.join('; '));
    });

    register('search', async () => {
        await executeCommand(vscode, 'focus');
        sidebar.focusSearch();
    });

    register('clearSearch', () => sidebar.clearSearch());
}

module.exports = { registerConnectionCommands, rememberCurrentFolder, connect };
