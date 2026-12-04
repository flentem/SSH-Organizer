'use strict';
// Conservative file helpers used whenever the extension modifies a file the user owns.
const fs = require('fs');
const crypto = require('crypto');

/** Upper bound for SSH configuration and import files read into memory. */
const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;

/**
 * Read a small regular file as UTF-8.
 * @param {string} file
 * @param {number} [maxBytes]
 * @returns {string}
 */
function readSmallTextFile(file, maxBytes = MAX_TEXT_FILE_BYTES) {
    const stats = fs.statSync(file);
    if (!stats.isFile()) throw new Error('Not a regular file: ' + file);
    if (stats.size > maxBytes) throw new Error('File is too large: ' + file);
    return fs.readFileSync(file, 'utf8');
}

/**
 * Write a timestamped private backup next to `file` and return its path.
 * The random suffix prevents collisions when two writes happen in the same millisecond.
 */
function writeBackup(file, contents) {
    const backup = `${file}.ssh-organizer-backup-${Date.now()}-${crypto.randomUUID()}`;
    fs.writeFileSync(backup, contents, { mode: 0o600, flag: 'wx' });
    return backup;
}

/**
 * Replace `file` with `contents` through a temporary file and rename.
 *
 * When `expectedContents` is given, the write is aborted if the file changed after
 * it was read, so an edit made by another program or VS Code window is never lost.
 *
 * @param {string} file
 * @param {string} contents
 * @param {{ mode?: number, expectedContents?: string }} [options]
 */
function replaceFileAtomically(file, contents, { mode = 0o600, expectedContents } = {}) {
    const temporary = `${file}.ssh-organizer-${crypto.randomUUID()}`;
    try {
        fs.writeFileSync(temporary, contents, { mode, flag: 'wx' });
        if (expectedContents !== undefined && readCurrentContents(file) !== expectedContents) {
            throw new Error('SSH configuration changed; retry');
        }
        fs.renameSync(temporary, file);
    } finally {
        fs.rmSync(temporary, { force: true });
    }
}

function readCurrentContents(file) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') return '';
        throw error;
    }
}

module.exports = { MAX_TEXT_FILE_BYTES, readSmallTextFile, writeBackup, replaceFileAtomically };
