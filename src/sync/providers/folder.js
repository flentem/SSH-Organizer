'use strict';
// "Synced folder" provider: writes the encrypted snapshot into a local folder that the
// user's own desktop client (OneDrive, Dropbox, Google Drive, iCloud, Syncthing, ...)
// synchronizes. Delivery to other computers is managed entirely by that client.
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { SNAPSHOT_FILE_NAME, MAX_DOCUMENT_BYTES, parseStoredDocument } = require('./document');

/**
 * Read a stored snapshot file without trusting its size or type.
 * Missing files are reported as "nothing stored".
 */
async function readSnapshotFile(file) {
    let handle;
    try {
        handle = await fs.open(file, 'r');
        const stats = await handle.stat();
        if (!stats.isFile() || stats.size > MAX_DOCUMENT_BYTES) throw new Error('Invalid storage file');
        // Read one byte more than allowed to detect files that grew after stat().
        const buffer = Buffer.alloc(MAX_DOCUMENT_BYTES + 1);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        if (bytesRead > MAX_DOCUMENT_BYTES) throw new Error('Storage file too large');
        return parseStoredDocument(buffer.subarray(0, bytesRead).toString('utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return parseStoredDocument(null);
        throw error;
    } finally {
        await handle?.close();
    }
}

/** @param {{ folder: string }} config */
function createFolderAdapter(config) {
    const file = path.join(config.folder, SNAPSHOT_FILE_NAME);
    return {
        // Desktop sync clients may resolve concurrent edits with conflict copies, so
        // atomic conflict protection cannot be guaranteed.
        conditional: false,
        async read() {
            const stats = await fs.stat(config.folder);
            if (!stats.isDirectory()) throw new Error('Choose an existing folder');
            return readSnapshotFile(file);
        },
        async write(text) {
            const temporary = `${file}.${crypto.randomUUID()}.tmp`;
            try {
                await fs.writeFile(temporary, text, { flag: 'wx', mode: 0o600 });
                await fs.rename(temporary, file);
            } finally {
                await fs.rm(temporary, { force: true });
            }
        },
    };
}

module.exports = { createFolderAdapter, readSnapshotFile };
