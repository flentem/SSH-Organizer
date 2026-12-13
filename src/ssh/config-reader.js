'use strict';
// Read-only access to the user's OpenSSH configuration.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isValidHostAlias, isValidHostname, isValidUser } = require('./hosts');
const { MAX_TEXT_FILE_BYTES, readSmallTextFile } = require('../utils/files');

const MAX_INCLUDE_DEPTH = 12;
const MAX_INCLUDED_FILES = 256;

/** Expand a leading `~` the way OpenSSH does. */
function expandHome(file) {
    return file.replace(/^~(?=$|[\\/])/, os.homedir());
}

/** Split a directive value into tokens, honouring simple single and double quotes. */
function tokenize(value) {
    const tokens = value.match(/"[^"]*"|'[^']*'|[^\s]+/g) || [];
    return tokens.map((token) => token.replace(/^['"]|['"]$/g, ''));
}

/** Convert a file-name glob (`*`, `?`) into an anchored regular expression. */
function globToRegExp(pattern) {
    const escaped = pattern.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp('^' + escaped + '$');
}

/**
 * Collect every concrete Host alias from an OpenSSH configuration, following
 * `Include` directives. Wildcard and negated patterns are skipped.
 *
 * Problems are collected as warnings instead of thrown, so one unreadable
 * include never hides the rest of the user's hosts.
 *
 * @param {string} configFile
 * @returns {{ hosts: string[], warnings: string[] }}
 */
function readHostAliases(configFile) {
    const hosts = new Set();
    const warnings = [];
    const visited = new Set();

    function readFile(file, depth) {
        if (depth > MAX_INCLUDE_DEPTH || visited.size >= MAX_INCLUDED_FILES) {
            warnings.push('Include limit reached');
            return;
        }
        try {
            const realPath = fs.realpathSync(file);
            if (visited.has(realPath)) return;
            visited.add(realPath);
            const contents = readSmallTextFile(realPath, MAX_TEXT_FILE_BYTES);
            for (const line of contents.split(/\r?\n/)) readLine(line, depth);
        } catch (error) {
            warnings.push('Cannot read ' + file + ': ' + (error.code || error.message));
        }
    }

    function readLine(line, depth) {
        const match = line.match(/^\s*(Host|Include)(?:\s*=\s*|\s+)(.+)$/i);
        if (!match) return;
        const keyword = match[1].toLowerCase();
        for (const token of tokenize(match[2])) {
            if (token.startsWith('#')) break;
            if (keyword === 'host') {
                if (isValidHostAlias(token)) hosts.add(token);
            } else {
                readInclude(token, depth);
            }
        }
    }

    function readInclude(token, depth) {
        // Relative includes in the user configuration are resolved against ~/.ssh.
        let file = expandHome(token);
        if (!path.isAbsolute(file)) file = path.join(os.homedir(), '.ssh', file);
        if (!/[*?[]/.test(file)) {
            readFile(file, depth + 1);
            return;
        }
        // Only the final path segment may contain `*` or `?`.
        const directory = path.dirname(file);
        const pattern = path.basename(file);
        if (/[*?[]/.test(directory) || pattern.includes('[')) {
            warnings.push('Unsupported Include glob: ' + token);
            return;
        }
        const matcher = globToRegExp(pattern);
        try {
            for (const name of fs.readdirSync(directory).sort()) {
                if (matcher.test(name)) readFile(path.join(directory, name), depth + 1);
            }
        } catch {
            warnings.push('Cannot expand Include: ' + token);
        }
    }

    readFile(configFile, 0);
    return { hosts: [...hosts], warnings };
}

/**
 * Read the HostName, User and Port of simple Host blocks in the main configuration file.
 *
 * Only blocks whose patterns are all concrete aliases are exported. Match blocks,
 * wildcard blocks, identity files, proxy commands and every other directive are
 * deliberately ignored, because they may contain credentials or commands.
 *
 * @param {string} configFile
 * @returns {Record<string, { hostname: string, user?: string, port?: number }>}
 */
function readConnectionTargets(configFile) {
    const targets = Object.create(null);
    let contents;
    try {
        contents = readSmallTextFile(configFile);
    } catch (error) {
        if (error.code === 'ENOENT') return targets;
        throw error;
    }

    let aliases = [];
    let current = {};
    const finishBlock = () => {
        if (!current.hostname) return;
        for (const alias of aliases) {
            if (!targets[alias]) targets[alias] = { ...current };
        }
    };

    for (const line of contents.split(/\r?\n/)) {
        const match = line.match(/^\s*(Host|Match|HostName|User|Port)\s*(?:=\s*|\s+)([^#]+?)\s*$/i);
        if (!match) continue;
        const keyword = match[1].toLowerCase();
        const value = match[2].trim();
        if (keyword === 'host' || keyword === 'match') {
            finishBlock();
            const patterns = value.split(/\s+/);
            aliases = keyword === 'host' && patterns.every(isValidHostAlias) ? patterns : [];
            current = {};
        } else if (keyword === 'hostname' && isValidHostname(value)) {
            current.hostname = value;
        } else if (keyword === 'user' && isValidUser(value)) {
            current.user = value;
        } else if (keyword === 'port' && /^\d+$/.test(value) && Number(value) > 0 && Number(value) < 65536) {
            current.port = Number(value);
        }
    }
    finishBlock();
    return targets;
}

/**
 * Read the IdentityFile and ProxyJump of simple Host blocks in the main configuration file,
 * for the edit form. These stay on this computer and are never synchronized.
 *
 * @param {string} configFile
 * @returns {Record<string, { identityFile?: string, identityFileCount: number, proxyJump?: string }>}
 */
function readHostOptions(configFile) {
    const options = Object.create(null);
    let contents;
    try {
        contents = readSmallTextFile(configFile);
    } catch (error) {
        if (error.code === 'ENOENT') return options;
        throw error;
    }
    let current = null;
    for (const line of contents.split(/\r?\n/)) {
        const match = line.match(/^\s*(Host|Match|IdentityFile|ProxyJump)\s*(?:=\s*|\s+)(.+?)\s*$/i);
        if (!match) continue;
        const keyword = match[1].toLowerCase();
        const value = match[2].startsWith('"') ? match[2].replace(/^"([^"]*)".*$/, '$1') : match[2].split(/\s+#/)[0];
        if (keyword === 'host' || keyword === 'match') {
            const patterns = value.split(/\s+/);
            current = keyword === 'host' && patterns.length === 1 && isValidHostAlias(patterns[0]) ? patterns[0] : null;
            if (current && !options[current]) options[current] = { identityFileCount: 0 };
            else if (current) current = null; // a second block for the same alias is not editable
        } else if (current && keyword === 'identityfile') {
            const entry = options[current];
            if (entry.identityFileCount++ === 0) entry.identityFile = value;
        } else if (current && keyword === 'proxyjump' && options[current].proxyJump === undefined) {
            options[current].proxyJump = value;
        }
    }
    return options;
}

/**
 * Every line of a disabled Host block starts with this marker, so OpenSSH and Remote - SSH
 * read the block as a comment. Enabling the host removes the marker again, which restores
 * the block exactly as it was.
 */
const DISABLED_MARKER = '#ssh-organizer-disabled ';

/**
 * Hosts disabled with SSH Organizer in the main configuration file, with their HostName,
 * User and Port when the block has them.
 * @param {string} configFile
 * @returns {Record<string, { hostname?: string, user?: string, port?: number }>}
 */
function readDisabledHosts(configFile) {
    const disabled = Object.create(null);
    let contents;
    try {
        contents = readSmallTextFile(configFile);
    } catch (error) {
        if (error.code === 'ENOENT') return disabled;
        throw error;
    }
    let current = null;
    for (const line of contents.split(/\r?\n/)) {
        if (!line.startsWith(DISABLED_MARKER)) {
            current = null;
            continue;
        }
        const match = line.slice(DISABLED_MARKER.length).match(/^\s*(Host|Match|HostName|User|Port)\s*(?:=\s*|\s+)([^#]+?)\s*$/i);
        if (!match) continue;
        const keyword = match[1].toLowerCase();
        const value = match[2].trim();
        if (keyword === 'host' || keyword === 'match') {
            current = keyword === 'host' && isValidHostAlias(value) && !disabled[value] ? value : null;
            if (current) disabled[current] = {};
        } else if (current && keyword === 'hostname' && isValidHostname(value)) {
            disabled[current].hostname = value;
        } else if (current && keyword === 'user' && isValidUser(value)) {
            disabled[current].user = value;
        } else if (current && keyword === 'port' && /^\d+$/.test(value) && Number(value) > 0 && Number(value) < 65536) {
            disabled[current].port = Number(value);
        }
    }
    return disabled;
}

module.exports = { readHostAliases, readConnectionTargets, readHostOptions, readDisabledHosts, expandHome, DISABLED_MARKER };
