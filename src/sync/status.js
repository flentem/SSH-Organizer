'use strict';
// Computes the synchronization indicator shown in the sidebar toolbar and settings page.
//
// Kinds: disabled | idle | pending | syncing | success | ready | conflict | error.
// `pending` (the flag) is reported separately because local changes can be pending while
// another state, such as an error, is displayed.

/**
 * @param {object} state
 * @param {string} state.provider
 * @param {boolean} state.hasPendingChanges local snapshot differs from the last synchronized baseline
 * @param {boolean} state.syncing
 * @param {string} state.statusKind kind reported by the last synchronization
 * @param {string} state.statusText message reported by the last synchronization
 * @returns {{ kind: string, text: string, detail: string, pending: boolean }}
 */
function computeSyncIndicator({ provider, hasPendingChanges, syncing, statusKind, statusText }) {
    if (provider === 'local') {
        return { kind: 'disabled', text: 'Local only', detail: 'Synchronization is disabled', pending: false };
    }
    const indicator = (kind, text, detail = statusText) => ({ kind, text, detail, pending: hasPendingChanges });

    if (syncing) return indicator('syncing', 'Synchronizing…', 'Reading or writing encrypted configuration');
    if (statusKind === 'conflict') return indicator('conflict', 'Sync conflict', statusText + ' — click the cloud icon');
    if (statusKind === 'error') {
        return hasPendingChanges
            ? indicator('error', 'Sync failed · pending', statusText + ' — local changes are still pending')
            : indicator('error', 'Sync failed');
    }
    if (hasPendingChanges) {
        return indicator('pending', 'Unsynced changes', 'Local changes have not been published. Click the cloud icon to synchronize.');
    }
    if (statusKind === 'pending') return indicator('pending', 'Sync needs attention');
    if (statusKind === 'success') {
        // A successful publish does not prove that other computers received it.
        if (provider === 'vscode') {
            return indicator('ready', 'Ready in VS Code', 'Last local Settings Sync reconciliation completed. Microsoft manages delivery; other-device receipt is not verified.');
        }
        if (provider === 'folder') {
            return indicator('success', 'Saved to folder', 'Last synchronization with the selected folder completed. External folder delivery is managed by your storage app.');
        }
        return indicator('success', 'Synced');
    }
    return indicator('idle', 'Not checked yet', 'Click the cloud icon to verify synchronization');
}

/** Classify a synchronization error message as a conflict or a general error. */
function statusKindForError(message) {
    return /remote changed|conflict|HTTP 412/i.test(message) ? 'conflict' : 'error';
}

module.exports = { computeSyncIndicator, statusKindForError };
