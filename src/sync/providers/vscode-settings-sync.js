'use strict';
// "VS Code Settings Sync" provider.
// The encrypted snapshot is stored in this extension's global state under a key that is
// registered for Settings Sync. Microsoft's service then delivers it to the user's other
// computers; the extension cannot observe or verify that delivery.
const { parseStoredDocument } = require('./document');

/** Global state key that is registered with `setKeysForSync`. Do not rename. */
const SETTINGS_SYNC_KEY = 'sshOrganizer.encryptedSnapshot.v1';

/** @param {{ globalState: import('vscode').Memento }} context */
function createSettingsSyncAdapter({ globalState }) {
    return {
        // Settings Sync merges values without compare-and-swap semantics.
        conditional: false,
        async read() {
            return parseStoredDocument(globalState.get(SETTINGS_SYNC_KEY, null));
        },
        async write(text) {
            await globalState.update(SETTINGS_SYNC_KEY, text);
        },
    };
}

module.exports = { SETTINGS_SYNC_KEY, createSettingsSyncAdapter };
