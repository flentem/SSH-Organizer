'use strict';
// Which SSH host this window is connected to.
//
// VS Code tells extensions that a window is remote (`env.remoteName`), but not which host
// it is connected to. With a folder open, the folder's URI contains the host. Without one,
// SSH Organizer relies on a note it leaves when it opens a connection: the new window picks
// it up on startup and remembers it in its own workspace state, so reloads keep it.
const { hostAliasFromRemoteUri, isValidHostAlias } = require('./ssh/hosts');

const PENDING_KEY = 'pendingConnection';
const WINDOW_KEY = 'connectedHost';
/** A note older than this belongs to a connection that never opened (or another window). */
const PENDING_MAX_AGE_MS = 2 * 60 * 1000;

/** Leave a note just before opening a window on `alias`. */
async function announceConnection(context, alias, now = Date.now()) {
    if (isValidHostAlias(alias)) await context.globalState.update(PENDING_KEY, { alias, at: now });
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @returns {{ alias: string, folder: string } | null} folder is '' when no folder is open
 */
function resolveConnectedHost(vscode, context, now = Date.now()) {
    const uri = vscode.workspace.workspaceFolders?.[0]?.uri;
    const fromFolder = hostAliasFromRemoteUri(uri);
    if (fromFolder) return { alias: fromFolder, folder: uri.path };
    if (vscode.env.remoteName !== 'ssh-remote') return null;

    const remembered = context.workspaceState?.get(WINDOW_KEY);
    if (isValidHostAlias(remembered)) return { alias: remembered, folder: '' };

    const pending = context.globalState.get(PENDING_KEY);
    if (!pending || !isValidHostAlias(pending.alias) || !(now - pending.at < PENDING_MAX_AGE_MS)) return null;
    // Claim the note, so another window opening later does not take it too.
    context.globalState.update(PENDING_KEY, undefined);
    context.workspaceState?.update(WINDOW_KEY, pending.alias);
    return { alias: pending.alias, folder: '' };
}

module.exports = { announceConnection, resolveConnectedHost, PENDING_MAX_AGE_MS };
