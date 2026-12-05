'use strict';
// Parsers for host lists exported by other SSH tools. They only extract the session name,
// hostname, user, port and (for MobaXterm) folder. Passwords and other settings are ignored.
//
// Every parser returns `{ name, hostname, user?, port?, groupPath: string[] }[]`; the
// values are validated later, before anything is written.

/** Decode a file that may be UTF-16 (regedit exports) or UTF-8, with or without a BOM. */
function decodeText(buffer) {
    if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
    if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return buffer.subarray(3).toString('utf8');
    return buffer.toString('utf8');
}

/** PuTTY stores `user@host` in HostName when the user typed it that way. */
function splitUserHost(hostname, user) {
    const at = hostname.lastIndexOf('@');
    if (at < 0) return { hostname, user };
    return { hostname: hostname.slice(at + 1), user: user || hostname.slice(0, at) };
}

function decodeSessionName(name) {
    try {
        return decodeURIComponent(name);
    } catch {
        return name;
    }
}

/**
 * PuTTY sessions, from `reg query HKCU\Software\SimonTatham\PuTTY\Sessions /s` output or
 * from a `.reg` file exported with regedit.
 */
function parsePuttySessions(text) {
    const sessions = new Map();
    let current = null;
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        const key = line.match(/^\[?HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\([^\\\]]+)\]?$/i);
        if (key) {
            current = { name: decodeSessionName(key[1]), values: {} };
            sessions.set(current.name, current);
            continue;
        }
        if (!current) continue;
        // `reg query`:   HostName    REG_SZ    example.com
        const queried = line.match(/^(\w+)\s+REG_(SZ|DWORD)\s+(.*)$/);
        // `.reg` file:   "HostName"="example.com"   or   "PortNumber"=dword:00000016
        const exported = line.match(/^"(\w+)"=(?:"((?:[^"\\]|\\.)*)"|dword:([0-9a-f]{8}))$/i);
        if (queried) {
            current.values[queried[1]] = queried[2] === 'DWORD' ? parseInt(queried[3], 16) : queried[3];
        } else if (exported) {
            current.values[exported[1]] = exported[3] !== undefined ? parseInt(exported[3], 16) : exported[2].replace(/\\(.)/g, '$1');
        }
    }

    const result = [];
    for (const { name, values } of sessions.values()) {
        if (name === 'Default Settings' || !values.HostName) continue;
        if (values.Protocol && String(values.Protocol).toLowerCase() !== 'ssh') continue;
        const { hostname, user } = splitUserHost(String(values.HostName).trim(), values.UserName ? String(values.UserName).trim() : undefined);
        result.push({
            name,
            hostname,
            ...(user ? { user } : {}),
            ...(Number.isInteger(values.PortNumber) ? { port: values.PortNumber } : {}),
            groupPath: [],
        });
    }
    return result;
}

const MOBAXTERM_SSH = '#109#';

/**
 * MobaXterm bookmarks, from a `.mxtsessions` export or `MobaXterm.ini`. Bookmark folders
 * (`SubRep=Customers\Acme`) become a group path.
 */
function parseMobaXtermSessions(text) {
    const result = [];
    let inBookmarks = false;
    let groupPath = [];
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        const section = line.match(/^\[(.+)\]$/);
        if (section) {
            inBookmarks = /^Bookmarks(_\d+)?$/i.test(section[1]);
            groupPath = [];
            continue;
        }
        if (!inBookmarks) continue;
        const separator = line.indexOf('=');
        if (separator < 1) continue;
        const key = line.slice(0, separator).trim();
        const value = line.slice(separator + 1).trim();
        if (key === 'SubRep') {
            groupPath = value.split('\\').map((part) => part.trim()).filter(Boolean);
            continue;
        }
        if (!value.startsWith(MOBAXTERM_SSH)) continue;
        // #109#0%hostname%port%username%...
        const fields = value.slice(MOBAXTERM_SSH.length).split('%');
        const hostname = (fields[1] || '').trim();
        if (!hostname) continue;
        const port = Number(fields[2]);
        const user = (fields[3] || '').trim();
        result.push({
            name: key,
            hostname,
            ...(user ? { user } : {}),
            ...(Number.isInteger(port) && port > 0 ? { port } : {}),
            groupPath,
        });
    }
    return result;
}

module.exports = { decodeText, parsePuttySessions, parseMobaXtermSessions, splitUserHost };
