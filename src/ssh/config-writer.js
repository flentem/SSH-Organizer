'use strict';
// Modifications of the user's OpenSSH configuration.
//
// Safety rules applied by every function in this module:
// - Only values that passed strict validation are written (no new directives can be injected).
// - The original file is backed up before it is changed.
// - The file is replaced atomically, and only if nobody changed it in the meantime.
// - Symbolic links, Include directives and shared or duplicate Host blocks are refused,
//   because editing them could silently change unrelated connections.
const fs = require('fs');
const path = require('path');
const { isValidHostAlias, normalizeConnectionTarget, isValidIdentityFile, isValidProxyJump } = require('./hosts');
const { MAX_TEXT_FILE_BYTES, writeBackup, replaceFileAtomically } = require('../utils/files');
const { DISABLED_MARKER } = require('./config-reader');

const DEFAULT_FILE_MODE = 0o600;

/** Quote a value containing spaces or `#`; validation already excludes double quotes. */
function quoteValue(value) {
    return /[\s#]/.test(value) ? `"${value}"` : value;
}

/** The indented IdentityFile and ProxyJump lines for the given (validated) options. */
function formatOptionDirectives(options, newline) {
    const lines = [];
    if (options.identityFile) {
        if (!isValidIdentityFile(options.identityFile)) throw new Error('Invalid key file path');
        lines.push(`    IdentityFile ${quoteValue(options.identityFile)}`);
    }
    if (options.proxyJump) {
        if (!isValidProxyJump(options.proxyJump)) throw new Error('Invalid jump host');
        lines.push(`    ProxyJump ${options.proxyJump}`);
    }
    if (options.identitiesOnly) lines.push('    IdentitiesOnly yes');
    return lines.map((line) => line + newline);
}

/** The indented HostName, User and Port lines of a block, each ending with `newline`. */
function formatManagedDirectives(target, newline) {
    const lines = [`    HostName ${target.hostname}`];
    if (target.user) lines.push(`    User ${target.user}`);
    if (target.port) lines.push(`    Port ${target.port}`);
    return lines.map((line) => line + newline);
}

/** Format one Host block. `newline` keeps the file's existing line endings. */
function formatHostBlock(alias, target, newline = '\n', options = {}) {
    return [`Host ${alias}${newline}`, ...formatManagedDirectives(target, newline), ...formatOptionDirectives(options, newline)].join('');
}

/**
 * True when the configuration starts with directives outside any Host or Match block.
 * Such global directives would become part of a Host block prepended in front of them.
 */
function startsWithGlobalDirectives(contents) {
    for (const line of contents.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        return !/^(Host|Match)(\s|=)/i.test(trimmed);
    }
    return false;
}

/** Read an existing regular, non-symlinked configuration file, or return null if it is missing. */
function readEditableConfig(file) {
    let stats;
    try {
        stats = fs.lstatSync(file);
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
    if (stats.isSymbolicLink()) throw new Error('Editing a symlinked SSH config is not supported; edit it manually');
    if (!stats.isFile() || stats.size > MAX_TEXT_FILE_BYTES) throw new Error('Unsupported SSH config file; edit manually');
    return { contents: fs.readFileSync(file, 'utf8'), mode: stats.mode & 0o777 };
}

/**
 * Add basic Host blocks for aliases that do not exist yet.
 *
 * New blocks are placed at the top of the file: OpenSSH uses the first value it finds,
 * so blocks placed after a `Host *` section would inherit its User or Port instead of
 * their own. If the file begins with global directives, a `Host *` line is inserted
 * after the new blocks so those directives keep applying to every host.
 *
 * @param {string} configFile
 * @param {Record<string, object>} targets alias -> { hostname, user?, port? }
 * @param {string[]} existingAliases aliases that must never be overwritten
 * @param {Record<string, { identityFile?: string, proxyJump?: string }>} [optionsByAlias] key file and jump host
 * @returns {number} the number of blocks added
 */
function addHostBlocks(configFile, targets, existingAliases, optionsByAlias = {}) {
    const missing = Object.entries(targets).filter(([alias]) => !existingAliases.includes(alias));
    if (!missing.length) return 0;
    for (const [alias] of missing) {
        if (!isValidHostAlias(alias)) throw new Error('Invalid SSH alias');
    }

    fs.mkdirSync(path.dirname(configFile), { recursive: true, mode: 0o700 });
    const existing = readEditableConfig(configFile);
    const original = existing?.contents ?? '';
    const newline = original.includes('\r\n') ? '\r\n' : '\n';

    const blocks = missing.map(([alias, target]) => formatHostBlock(alias, normalizeConnectionTarget(target), newline, optionsByAlias[alias]));
    let updated = blocks.join(newline);
    if (startsWithGlobalDirectives(original)) updated += newline + 'Host *' + newline;
    else if (original) updated += newline;
    updated += original;

    if (original) writeBackup(configFile, original);
    replaceFileAtomically(configFile, updated, {
        mode: existing?.mode ?? DEFAULT_FILE_MODE,
        expectedContents: original,
    });
    return missing.length;
}

/**
 * Locate the single standalone `Host <alias>` block in the main configuration.
 *
 * Throws when the block cannot be edited unambiguously: when the file uses Include,
 * when the alias shares a Host line with other patterns, or when it appears more than once.
 *
 * @returns {{ contents: string, lines: string[], start: number, end: number, mode: number }}
 *   `lines` keep their line endings; the block spans `lines[start]` up to, not including, `lines[end]`.
 */
function findStandaloneHostBlock(configFile, alias) {
    if (!isValidHostAlias(alias)) throw new Error('Invalid SSH alias');
    const existing = readEditableConfig(configFile);
    if (!existing) throw new Error('SSH configuration file not found');

    const lines = existing.contents.match(/[^\n]*\n|[^\n]+$/g) || [];
    const matches = [];
    let start = -1;
    let end = lines.length;

    for (let index = 0; index < lines.length; index++) {
        const directive = lines[index].match(/^\s*([a-z]+)(?:\s*=\s*|\s+)(.*?)\s*$/i);
        if (!directive) continue;
        const keyword = directive[1].toLowerCase();
        if (keyword === 'include') {
            throw new Error('SSH config contains Include directives; edit the connection manually to avoid changing shared rules');
        }
        if (keyword !== 'host' && keyword !== 'match') continue;
        if (start >= 0 && end === lines.length) end = index;
        if (keyword !== 'host') continue;

        const patterns = directive[2].split('#')[0].trim().split(/\s+/).map((pattern) => pattern.replace(/^['"]|['"]$/g, ''));
        if (!patterns.some((pattern) => pattern.toLowerCase() === alias.toLowerCase())) continue;
        if (patterns.length !== 1 || patterns[0] !== alias) {
            throw new Error('Shared or ambiguous Host block; edit manually');
        }
        matches.push(index);
        if (start < 0) start = index;
    }

    if (matches.length !== 1) {
        throw new Error('Expected exactly one standalone Host block in the main SSH config; edit manually');
    }
    return { contents: existing.contents, lines, start, end, mode: existing.mode };
}

/**
 * Replace the HostName, User and Port of a standalone Host block, or remove the block.
 * IdentityFile and ProxyJump are replaced only when `options` contains them (a string sets
 * the value, null removes it); so is IdentitiesOnly (true writes `IdentitiesOnly yes`).
 * All other directives and comments in the block are kept.
 *
 * @param {string} configFile
 * @param {string} alias
 * @param {{ hostname: string, user?: string, port?: number } | null} target null removes the block
 * @param {{ identityFile?: string | null, proxyJump?: string | null, identitiesOnly?: boolean | null }} [options]
 * @returns {string} path of the backup of the previous file
 */
function changeHostBlock(configFile, alias, target, options = {}) {
    const block = findStandaloneHostBlock(configFile, alias);
    const newline = block.contents.includes('\r\n') ? '\r\n' : '\n';

    let replacement = [];
    if (target !== null) {
        const normalized = normalizeConnectionTarget(target);
        const header = block.lines[block.start].replace(/\r?\n$/, '') + newline;
        const managed = ['HostName', 'User', 'Port'];
        if (options.identityFile !== undefined) managed.push('IdentityFile');
        if (options.proxyJump !== undefined) managed.push('ProxyJump');
        if (options.identitiesOnly !== undefined) managed.push('IdentitiesOnly');
        const managedLine = new RegExp('^\\s*(' + managed.join('|') + ')(?:\\s*=\\s*|\\s+)', 'i');
        const otherDirectives = block.lines.slice(block.start + 1, block.end).filter((line) => !managedLine.test(line));
        const optionLines = formatOptionDirectives({
            identityFile: options.identityFile || undefined,
            proxyJump: options.proxyJump || undefined,
            identitiesOnly: options.identitiesOnly === true,
        }, newline);
        replacement = [header, ...formatManagedDirectives(normalized, newline), ...optionLines, ...otherDirectives];
    }

    const updated = [
        ...block.lines.slice(0, block.start),
        ...replacement,
        ...block.lines.slice(block.end),
    ].join('');

    if (fs.readFileSync(configFile, 'utf8') !== block.contents) throw new Error('SSH configuration changed; retry');
    const backup = writeBackup(configFile, block.contents);
    replaceFileAtomically(configFile, updated, { mode: block.mode, expectedContents: block.contents });
    return backup;
}

/** Write `updated` in place of `original` (which must still be on disk), after a backup. */
function replaceConfig(configFile, original, updated, mode) {
    if (fs.readFileSync(configFile, 'utf8') !== original) throw new Error('SSH configuration changed; retry');
    const backup = writeBackup(configFile, original);
    replaceFileAtomically(configFile, updated, { mode, expectedContents: original });
    return backup;
}

/**
 * Disable a host: every line of its standalone Host block gets the disabled marker, so
 * OpenSSH, Remote - SSH and other tools no longer see it. Nothing else changes.
 * @returns {string} path of the backup of the previous file
 */
function disableHostBlock(configFile, alias) {
    const block = findStandaloneHostBlock(configFile, alias);
    const updated = block.lines.map((line, index) => (index >= block.start && index < block.end ? DISABLED_MARKER + line : line)).join('');
    return replaceConfig(configFile, block.contents, updated, block.mode);
}

/**
 * The lines of a disabled host's block: from its marked Host line up to the first line
 * without the marker. Exactly one such block must exist.
 */
function findDisabledHostBlock(configFile, alias) {
    if (!isValidHostAlias(alias)) throw new Error('Invalid SSH alias');
    const existing = readEditableConfig(configFile);
    if (!existing) throw new Error('SSH configuration file not found');
    const lines = existing.contents.match(/[^\n]*\n|[^\n]+$/g) || [];
    const header = new RegExp('^' + DISABLED_MARKER + '\\s*[Hh][Oo][Ss][Tt](?:\\s*=\\s*|\\s+)' + alias.replace(/[.]/g, '\\.') + '\\s*\\r?\\n?$');
    const starts = lines.map((line, index) => (header.test(line) ? index : -1)).filter((index) => index >= 0);
    if (starts.length !== 1) throw new Error('Expected exactly one disabled Host block for ' + alias + '; edit the SSH configuration manually');
    // The block ends at the first line without the marker, or at the next disabled
    // Host or Match line (two neighboring disabled hosts are two blocks).
    const nextBlock = new RegExp('^' + DISABLED_MARKER + '\\s*(Host|Match)(\\s*=\\s*|\\s+)', 'i');
    let end = starts[0] + 1;
    while (end < lines.length && lines[end].startsWith(DISABLED_MARKER) && !nextBlock.test(lines[end])) end++;
    return { contents: existing.contents, lines, start: starts[0], end, mode: existing.mode };
}

/** Enable a disabled host: remove the marker from its lines, restoring the block exactly. */
function enableHostBlock(configFile, alias) {
    const block = findDisabledHostBlock(configFile, alias);
    const updated = block.lines.map((line, index) => (index >= block.start && index < block.end ? line.slice(DISABLED_MARKER.length) : line)).join('');
    return replaceConfig(configFile, block.contents, updated, block.mode);
}

/** Delete a disabled host's block. */
function removeDisabledHostBlock(configFile, alias) {
    const block = findDisabledHostBlock(configFile, alias);
    const updated = [...block.lines.slice(0, block.start), ...block.lines.slice(block.end)].join('');
    return replaceConfig(configFile, block.contents, updated, block.mode);
}

module.exports = { addHostBlocks, findStandaloneHostBlock, changeHostBlock, formatHostBlock, disableHostBlock, enableHostBlock, removeDisabledHostBlock };
