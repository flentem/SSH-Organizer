'use strict';
// Validation rules for SSH aliases and the basic connection fields the extension manages.
// These rules are intentionally strict: values end up in the user's OpenSSH configuration,
// so anything that could introduce a new directive or a command-line option is rejected.
const { RESERVED_KEYS, isPlainObject, isSafeText, pickDefined } = require('../utils/validation');

const ALIAS_PATTERN = /^[a-zA-Z0-9_.@-]+$/;
const HOSTNAME_PATTERN = /^[a-zA-Z0-9_.:%-]+$/;
const USER_PATTERN = /^[a-zA-Z0-9_.-]+$/;
const MAX_FIELD_LENGTH = 255;

/**
 * True for an SSH alias that can be used safely as a Host pattern and a
 * Remote - SSH authority. Wildcards, negations and option-like values are refused.
 * @param {unknown} alias
 */
function isValidHostAlias(alias) {
    return typeof alias === 'string'
        && ALIAS_PATTERN.test(alias)
        && !alias.startsWith('-')
        && !RESERVED_KEYS.has(alias);
}

function isValidHostname(hostname) {
    return isSafeText(hostname, MAX_FIELD_LENGTH) && HOSTNAME_PATTERN.test(hostname) && !hostname.startsWith('-');
}

function isValidUser(user) {
    return isSafeText(user, MAX_FIELD_LENGTH) && USER_PATTERN.test(user);
}

function isValidPort(port) {
    return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/**
 * Validate a `{ hostname, user?, port? }` connection target and return a copy that
 * contains only those fields.
 * @returns {{ hostname: string, user?: string, port?: number }}
 */
function normalizeConnectionTarget(target) {
    const valid = isPlainObject(target)
        && isValidHostname(target.hostname)
        && (target.user === undefined || isValidUser(target.user))
        && (target.port === undefined || isValidPort(target.port));
    if (!valid) throw new Error('Invalid SSH target');
    return pickDefined(target, ['hostname', 'user', 'port']);
}

/**
 * A private key file for `IdentityFile`: an absolute path or one starting with `~/`.
 * Spaces are allowed (the value is quoted when written); quotes and options are not.
 */
function isValidIdentityFile(file) {
    return isSafeText(file, 1024)
        && file.trim() === file && file !== ''
        && !file.includes('"')
        && (file.startsWith('/') || /^~[\\/]/.test(file) || /^[a-zA-Z]:[\\/]/.test(file));
}

const JUMP_HOST_PATTERN = /^(?:[a-zA-Z0-9_.-]+@)?(?:[a-zA-Z0-9_.-]+|\[[0-9a-fA-F:.]+\])(?::\d{1,5})?$/;

/** A `ProxyJump` value: `none`, or up to 10 comma-separated `[user@]host[:port]` hops. */
function isValidProxyJump(value) {
    if (!isSafeText(value, 1024) || value === '') return false;
    if (value === 'none') return true;
    const hops = value.split(',');
    return hops.length <= 10 && hops.every((hop) => JUMP_HOST_PATTERN.test(hop) && !hop.startsWith('-'));
}

/**
 * Validate `{ identityFile?, proxyJump? }` from a form. Empty strings mean "none".
 * @returns {{ identityFile?: string, proxyJump?: string }}
 */
function normalizeHostOptions(options = {}) {
    const result = {};
    const identityFile = typeof options.identityFile === 'string' ? options.identityFile.trim() : '';
    const proxyJump = typeof options.proxyJump === 'string' ? options.proxyJump.trim() : '';
    if (identityFile) {
        if (!isValidIdentityFile(identityFile)) throw new Error('Enter the full path of the key file, for example ~/.ssh/id_ed25519');
        result.identityFile = identityFile;
    }
    if (proxyJump) {
        if (!isValidProxyJump(proxyJump)) throw new Error('Enter the jump host as an SSH alias or user@host:port');
        result.proxyJump = proxyJump;
    }
    return result;
}

/**
 * Remote - SSH may encode an authority as hex JSON (`7b22686f73744e616d65...`).
 * Returns the plain alias for such authorities and the input unchanged otherwise.
 * @param {string} authorityHost the part after `ssh-remote+`
 */
function decodeRemoteAuthorityHost(authorityHost) {
    const looksEncoded = typeof authorityHost === 'string'
        && /^7b[0-9a-f]+$/i.test(authorityHost)
        && authorityHost.length % 2 === 0
        && authorityHost.length <= 8192;
    if (!looksEncoded) return authorityHost;
    try {
        const decoded = JSON.parse(Buffer.from(authorityHost, 'hex').toString('utf8'));
        return isValidHostAlias(decoded.hostName) ? decoded.hostName : authorityHost;
    } catch {
        return authorityHost;
    }
}

/** Prefix of Remote - SSH workspace authorities, e.g. `ssh-remote+my-server`. */
const REMOTE_AUTHORITY_PREFIX = 'ssh-remote+';

/**
 * Extract the SSH alias from a `vscode-remote://ssh-remote+alias/path` URI.
 * @returns {string | null}
 */
function hostAliasFromRemoteUri(uri) {
    if (uri?.scheme !== 'vscode-remote' || !uri.authority.startsWith(REMOTE_AUTHORITY_PREFIX)) return null;
    const alias = decodeRemoteAuthorityHost(uri.authority.slice(REMOTE_AUTHORITY_PREFIX.length));
    return isValidHostAlias(alias) ? alias : null;
}

module.exports = {
    REMOTE_AUTHORITY_PREFIX,
    isValidHostAlias,
    isValidHostname,
    isValidUser,
    isValidPort,
    normalizeConnectionTarget,
    isValidIdentityFile,
    isValidProxyJump,
    normalizeHostOptions,
    decodeRemoteAuthorityHost,
    hostAliasFromRemoteUri,
};
