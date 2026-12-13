'use strict';
// Opening connections through Microsoft Remote - SSH or a terminal, plus view-related commands.
const os = require('os');
const grouping = require('../organization/grouping');
const { isValidHostAlias, hostAliasFromRemoteUri, REMOTE_AUTHORITY_PREFIX } = require('../ssh/hosts');
const { registerCommand, executeCommand, pickHost, ensureLocalHost } = require('./command-helpers');
const { buildSshTerminalCommand, resolveSshExecutable } = require('../ssh/terminal');
const { announceConnection } = require('../connected-host');
const { homepage, publisher, name: packageName } = require('../../package.json');

/** Website of the publisher, linked from the About page. */
const PUBLISHER_WEBSITE = 'https://flentem.com/';

/** The walkthrough contributed in package.json, as `<extension id>#<walkthrough id>`. */
const WALKTHROUGH_ID = publisher + '.' + packageName + '#gettingStarted';

const REMOTE_SSH_EXTENSION_ID = 'ms-vscode-remote.remote-ssh';

/**
 * Open a host (or one of its saved folders) in the current or a new window.
 * Remote - SSH performs the connection and authentication.
 */
async function connect(vscode, app, node, newWindow) {
    const alias = await pickHost(vscode, app, node);
    if (!alias || !isValidHostAlias(alias)) return;
    if (!vscode.extensions.getExtension(REMOTE_SSH_EXTENSION_ID)) throw new Error('Install Microsoft Remote - SSH first.');
    if (!await ensureLocalHost(vscode, app, alias)) return;
    const authority = REMOTE_AUTHORITY_PREFIX + alias;
    // Recorded first: connecting in the current window reloads it.
    await app.recordRecentHost(alias);
    // Another window is already connected to this host: VS Code focuses the window that has
    // its folder open instead of opening the folder a second time.
    const open = app.openWindows?.openWindows().get(alias);
    if (!node?.folder && open && !open.current && open.folder) {
        const folderUri = vscode.Uri.from({ scheme: 'vscode-remote', authority, path: open.folder });
        await vscode.commands.executeCommand('vscode.openFolder', folderUri, { forceNewWindow: true });
        return;
    }
    // Tells the new window which host it is on, also when no folder is opened.
    await announceConnection(app.context, alias);
    if (node?.folder) {
        const folderUri = vscode.Uri.from({ scheme: 'vscode-remote', authority, path: node.folder });
        await vscode.commands.executeCommand('vscode.openFolder', folderUri, { forceNewWindow: newWindow });
    } else {
        await vscode.commands.executeCommand('vscode.newWindow', { remoteAuthority: authority, reuseWindow: !newWindow });
    }
}

/**
 * Open an interactive `ssh` session to a host (or one of its folders) in VS Code's terminal.
 * The terminal runs on this computer, where the SSH configuration and keys are.
 */
async function openTerminal(vscode, app, node) {
    const alias = await pickHost(vscode, app, node);
    if (!alias || !isValidHostAlias(alias)) return;
    if (!await ensureLocalHost(vscode, app, alias)) return;
    const { shellPath, shellArgs } = buildSshTerminalCommand({
        alias,
        folder: node?.type === 'folder' ? node.folder : undefined,
        sshPath: resolveSshExecutable(vscode),
        configFile: app.sshConfig.configFile(),
    });
    const label = app.store.readOrganizer().hosts[alias]?.label || alias;
    const terminal = vscode.window.createTerminal({
        name: 'SSH: ' + label,
        shellPath,
        shellArgs,
        // A local working directory keeps the terminal on this computer, also in remote windows.
        cwd: vscode.Uri.file(os.homedir()),
        iconPath: new vscode.ThemeIcon('terminal'),
    });
    terminal.show();
    await app.recordRecentHost(alias);
}

/**
 * Save the folder open in this remote window as a shortcut of its host.
 * Only the path is recorded; folder contents are never read.
 * @returns {Promise<boolean>} whether a remote SSH folder is open
 */
async function rememberCurrentFolder(vscode, app) {
    // Every remote SSH folder of the window: one folder, or several in a multi-root workspace.
    const folders = (vscode.workspace.workspaceFolders || [])
        .map((folder) => ({ alias: hostAliasFromRemoteUri(folder.uri), path: folder.uri.path }))
        .filter((folder) => folder.alias);
    if (!folders.length) return false;
    const organizer = app.store.readOrganizer();
    const missing = folders.filter(({ alias, path }) => !(organizer.hosts[alias]?.folders || []).includes(path));
    if (missing.length) {
        await app.updateOrganizer((latest) => {
            for (const { alias, path } of missing) grouping.addRemoteFolder(latest, alias, path);
        });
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

    register('openTerminal', (node) => openTerminal(vscode, app, node));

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

    register('openPublisherWebsite', () => vscode.env.openExternal(vscode.Uri.parse(PUBLISHER_WEBSITE)));

    register('getStarted', () => vscode.commands.executeCommand('workbench.action.openWalkthrough', WALKTHROUGH_ID, false));

    register('openKeybindings', () => vscode.commands.executeCommand('workbench.action.openGlobalKeybindings', 'sshOrganizer'));

    register('refresh', () => {
        app.reloadSshConfig();
        if (app.store.readPreferences().checkReachability) app.reachability?.checkNow().catch(() => {});
        app.sync.schedule();
        if (app.sshConfig.warnings.length) vscode.window.showWarningMessage(app.sshConfig.warnings.join('; '));
    });

    register('search', async () => {
        await executeCommand(vscode, 'focus');
        sidebar.focusSearch();
    });

    register('clearSearch', () => sidebar.clearSearch());
}

module.exports = { registerConnectionCommands, rememberCurrentFolder, connect, openTerminal, WALKTHROUGH_ID };
