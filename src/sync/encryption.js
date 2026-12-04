'use strict';
// End-to-end encryption of configuration snapshots before they leave the computer.
//
//   key        = scrypt(masterKey, random 16-byte salt, N=2^15, r=8, p=1) -> 32 bytes
//   ciphertext = AES-256-GCM(key, random 12-byte nonce, JSON snapshot, fixed AAD)
//
// Only Node.js built-in cryptography is used. The master key never leaves this module
// and is never sent to a storage provider.
//
// COMPATIBILITY: the format name and the additional authenticated data (AAD) must never
// change, otherwise snapshots written by earlier versions could no longer be decrypted.
// The AAD keeps the extension's original name for that reason.
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

const ENCRYPTED_FORMAT = 'ssh-organizer-e2ee-v1';
// Keeps the product's former name on purpose: it is bound into every existing snapshot,
// and changing it would make them impossible to decrypt.
const ADDITIONAL_AUTHENTICATED_DATA = Buffer.from('private-ssh-organizer:snapshot:v1');
const SCRYPT_OPTIONS = Object.freeze({ N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_PLAINTEXT_BYTES = 1024 * 1024;

async function deriveKey(masterKey, salt) {
    if (typeof masterKey !== 'string' || masterKey.length === 0) throw new Error('Encryption passphrase must not be empty');
    return scrypt(masterKey, salt, KEY_BYTES, SCRYPT_OPTIONS);
}

/**
 * Decode a canonical base64 field of an encrypted document and check its length.
 * Non-canonical encodings are refused so a document has exactly one valid representation.
 */
function decodeField(value, minBytes, maxBytes = minBytes) {
    const maxEncodedLength = Math.ceil(maxBytes / 3) * 4;
    if (typeof value !== 'string' || value.length > maxEncodedLength || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
        throw new Error('Invalid encrypted snapshot');
    }
    const bytes = Buffer.from(value, 'base64');
    if (bytes.length < minBytes || bytes.length > maxBytes || bytes.toString('base64') !== value) {
        throw new Error('Invalid encrypted snapshot');
    }
    return bytes;
}

/** True when `document` claims to be an encrypted snapshot (it may still be invalid). */
function isEncryptedDocument(document) {
    return document?.format === ENCRYPTED_FORMAT;
}

/**
 * Encrypt a JSON-serializable snapshot.
 * @param {object} snapshot
 * @param {string} masterKey
 * @returns {Promise<{ format: string, salt: string, iv: string, tag: string, ciphertext: string }>}
 */
async function encryptSnapshot(snapshot, masterKey) {
    const plaintext = Buffer.from(JSON.stringify(snapshot));
    if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new Error('Configuration exceeds 1 MB');
    const salt = crypto.randomBytes(SALT_BYTES);
    const nonce = crypto.randomBytes(NONCE_BYTES);
    const key = await deriveKey(masterKey, salt);
    try {
        const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
        cipher.setAAD(ADDITIONAL_AUTHENTICATED_DATA);
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        return {
            format: ENCRYPTED_FORMAT,
            salt: salt.toString('base64'),
            iv: nonce.toString('base64'),
            tag: cipher.getAuthTag().toString('base64'),
            ciphertext: ciphertext.toString('base64'),
        };
    } finally {
        key.fill(0);
        plaintext.fill(0);
    }
}

/**
 * Decrypt and parse an encrypted snapshot. The result is untrusted and must still be
 * validated with `validateSnapshot` before use.
 * @param {unknown} document
 * @param {string} masterKey
 */
async function decryptSnapshot(document, masterKey) {
    if (!isEncryptedDocument(document)) throw new Error('Unsupported encrypted format');
    const salt = decodeField(document.salt, SALT_BYTES);
    const nonce = decodeField(document.iv, NONCE_BYTES);
    const tag = decodeField(document.tag, TAG_BYTES);
    const ciphertext = decodeField(document.ciphertext, 1, MAX_PLAINTEXT_BYTES);
    const key = await deriveKey(masterKey, salt);
    try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
        decipher.setAAD(ADDITIONAL_AUTHENTICATED_DATA);
        decipher.setAuthTag(tag);
        const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        try {
            return JSON.parse(plaintext.toString('utf8'));
        } finally {
            plaintext.fill(0);
        }
    } catch {
        // Do not reveal whether the key, the tag or the JSON was wrong.
        throw new Error('Cannot decrypt snapshot: wrong passphrase or damaged data');
    } finally {
        key.fill(0);
    }
}

module.exports = { ENCRYPTED_FORMAT, encryptSnapshot, decryptSnapshot, isEncryptedDocument };
