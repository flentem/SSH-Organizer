'use strict';
// The stored document format shared by every storage provider.
// Providers only ever handle encrypted documents; plaintext is refused in both directions.
const crypto = require('crypto');
const { isEncryptedDocument } = require('../encryption');

/** File name used by the folder and GitHub Gist providers. */
const SNAPSHOT_FILE_NAME = 'ssh-organizer.enc.json';
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;

function sha256Hex(text) {
    return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * @typedef {object} StoredEntry
 * @property {object | null} data the encrypted document, or null when nothing is stored yet
 * @property {string | null} version SHA-256 of the stored text; identifies the exact remote state
 * @property {string | null} [etag] HTTP entity tag, used for conditional writes
 */

/**
 * Parse stored text into a {@link StoredEntry}. `null` means "no document stored".
 * @param {string | null} text
 * @param {string | null} [etag]
 * @returns {StoredEntry}
 */
function parseStoredDocument(text, etag = null) {
    if (text === null) return { data: null, version: null, etag: null };
    if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_DOCUMENT_BYTES) throw new Error('Invalid storage document size');
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        throw new Error('Expected an encrypted SSH Organizer snapshot');
    }
    if (!isEncryptedDocument(data)) throw new Error('Expected an encrypted SSH Organizer snapshot');
    return { data, version: sha256Hex(text), etag };
}

/** Serialize an encrypted document for upload, refusing anything that is not encrypted. */
function serializeEncryptedDocument(document) {
    if (!isEncryptedDocument(document)) throw new Error('Refusing to upload plaintext');
    const text = JSON.stringify(document);
    if (Buffer.byteLength(text) > MAX_DOCUMENT_BYTES) throw new Error('Snapshot too large');
    return text;
}

module.exports = { SNAPSHOT_FILE_NAME, MAX_DOCUMENT_BYTES, sha256Hex, parseStoredDocument, serializeEncryptedDocument };
