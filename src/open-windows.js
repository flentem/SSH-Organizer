'use strict';
// Which SSH hosts have a VS Code window open on this computer.
//
// Each window that is connected to an SSH host writes a small presence entry into the
// extension's global state, which all windows of the VS Code profile share. The entry is
// renewed regularly and removed when the window closes; entries that were not renewed
// (for example after a crash) are ignored. Nothing leaves this computer.
const crypto = require('crypto');
const { hostAliasFromRemoteUri } = require('./ssh/hosts');

const HEARTBEAT_MS = 30 * 1000;
const STALE_AFTER_MS = 90 * 1000;
const POLL_MS = 15 * 1000;

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('./app').OrganizerApp} app
 * @param {{ now?: () => number }} [options]
 */
function createOpenWindowTracker(vscode, app, { now = Date.now } = {}) {
    const windowId = crypto.randomUUID();
    const uri = vscode.workspace.workspaceFolders?.[0]?.uri;
    const alias = hostAliasFromRemoteUri(uri);
    const timers = [];
    let disposed = false;

    /** Presence entries of other windows that are still alive, by alias. */
    function openWindows() {
        const result = new Map();
        for (const [id, entry] of Object.entries(app.store.readOpenWindows())) {
            if (now() - entry.at > STALE_AFTER_MS) continue;
            if (!result.has(entry.alias) || id === windowId) result.set(entry.alias, { ...entry, current: id === windowId });
        }
        return result;
    }

    async function announce() {
        if (disposed) return;
        await app.store.writeWindowPresence(windowId, { alias, folder: uri.path, at: now() }, STALE_AFTER_MS, now());
    }

    // Redraw when windows open or close elsewhere.
    let lastSeen = '';
    const poll = () => {
        const seen = [...openWindows().keys()].sort().join(',');
        if (seen !== lastSeen) {
            lastSeen = seen;
            app.notifyChanged();
        }
    };

    if (alias) {
        announce().catch(() => {});
        timers.push(setInterval(() => announce().catch(() => {}), HEARTBEAT_MS));
    }
    timers.push(setInterval(poll, POLL_MS));

    return {
        windowId,
        openWindows,
        dispose() {
            disposed = true;
            timers.forEach(clearInterval);
            if (alias) app.store.writeWindowPresence(windowId, undefined, STALE_AFTER_MS, now()).catch(() => {});
        },
    };
}

module.exports = { createOpenWindowTracker, STALE_AFTER_MS };
