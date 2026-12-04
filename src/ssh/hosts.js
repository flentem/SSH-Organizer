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
    decodeRemoteAuthorityHost,
    hostAliasFromRemoteUri,
};
