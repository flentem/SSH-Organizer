'use strict';
// A health check for the main SSH configuration file. It only reads the file (and checks
// whether included and key files exist); nothing is changed.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expandHome } = require('./config-reader');
const { readSmallTextFile } = require('../utils/files');

/**
 * @typedef {object} ConfigIssue
 * @property {number} line zero-based line number
 * @property {'error' | 'warning' | 'information'} severity
 * @property {string} message
 */

/** Split `Keyword value` or `Keyword=value`; returns null for comments and blank lines. */
function parseDirective(line) {
    const match = line.match(/^\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.*?)\s*$/);
    if (!match || line.trim().startsWith('#')) return null;
    return { keyword: match[1].toLowerCase(), name: match[1], value: match[2] };
}

const unquote = (value) => value.replace(/^"(.*)"$/, '$1');
/** Paths with OpenSSH tokens (%d, %u, ...) or environment variables cannot be checked. */
const isCheckablePath = (value) => !/[%$]/.test(value);

/** Does a (possibly globbed) Include path match at least one file? */
function includeExists(value) {
    let file = expandHome(unquote(value));
    if (!path.isAbsolute(file)) file = path.join(os.homedir(), '.ssh', file);
    if (!/[*?[]/.test(file)) return fs.existsSync(file);
    const directory = path.dirname(file);
    const pattern = new RegExp('^' + path.basename(file).replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    try {
        return fs.readdirSync(directory).some((name) => pattern.test(name));
    } catch {
        return false;
    }
}

/**
 * Check the SSH configuration file for common problems.
 * @param {string} configFile
 * @returns {ConfigIssue[]}
 */
function checkSshConfig(configFile) {
    const issues = [];
    let contents;
    try {
        contents = readSmallTextFile(configFile);
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        return [{ line: 0, severity: 'error', message: 'Cannot read the SSH configuration: ' + (error.code || error.message) }];
    }

    // OpenSSH refuses a configuration that other users can write to.
    if (process.platform !== 'win32') {
        const mode = fs.statSync(configFile).mode;
        if (mode & 0o022) {
            issues.push({ line: 0, severity: 'error', message: 'Other users can write to this file, so OpenSSH refuses to use it ("Bad owner or permissions"). Fix it with: chmod 600 ' + configFile });
        }
    }

    const lines = contents.split(/\r?\n/);
    const blocks = [];
    let current = null;
    lines.forEach((text, line) => {
        const directive = parseDirective(text);
        if (!directive) return;
        if (directive.keyword === 'host' || directive.keyword === 'match') {
            current = { line, keyword: directive.keyword, patterns: directive.value.split('#')[0].trim().split(/\s+/), options: new Map() };
            blocks.push(current);
            return;
        }
        if (current && !current.options.has(directive.keyword)) current.options.set(directive.keyword, directive.name);

        if (directive.keyword === 'include') {
            for (const value of directive.value.match(/"[^"]*"|\S+/g) || []) {
                if (isCheckablePath(value) && !includeExists(value)) {
                    issues.push({ line, severity: 'warning', message: 'Include points to ' + unquote(value) + ', which does not exist.' });
                }
            }
        }
        if (directive.keyword === 'identityfile') {
            const value = unquote(directive.value);
            if (isCheckablePath(value) && value.toLowerCase() !== 'none' && !fs.existsSync(expandHome(value))) {
                issues.push({ line, severity: 'warning', message: 'Key file ' + value + ' does not exist.' });
            }
        }
    });

    // The same alias in several Host blocks: OpenSSH merges them, first value wins.
    const firstBlockOf = new Map();
    for (const block of blocks.filter((candidate) => candidate.keyword === 'host')) {
        for (const pattern of block.patterns) {
            if (/[*?!]/.test(pattern)) continue;
            const key = pattern.toLowerCase();
            if (firstBlockOf.has(key)) {
                issues.push({ line: block.line, severity: 'warning', message: 'Host ' + pattern + ' is also defined on line ' + (firstBlockOf.get(key) + 1) + '. OpenSSH combines them and uses the first value of each setting.' });
            } else {
                firstBlockOf.set(key, block.line);
            }
        }
    }

    // "Host *" before other blocks: its settings win over the same settings below it.
    blocks.forEach((block, index) => {
        if (block.keyword !== 'host' || !block.patterns.includes('*')) return;
        const later = blocks.slice(index + 1).filter((candidate) => candidate.keyword === 'host');
        const overridden = [...block.options].filter(([option]) => later.some((candidate) => candidate.options.has(option))).map(([, name]) => name);
        if (overridden.length) {
            issues.push({
                line: block.line,
                severity: 'warning',
                message: 'Host * comes before other Host blocks, so its ' + overridden.join(', ') + ' setting' + (overridden.length > 1 ? 's override' : ' overrides')
                    + ' theirs (OpenSSH uses the first value). Move Host * to the end of the file.',
            });
        }
    });

    return issues.sort((a, b) => a.line - b.line);
}

module.exports = { checkSshConfig };
