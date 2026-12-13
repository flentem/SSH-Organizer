'use strict';
// The configuration snapshot is the unit that is synchronized, exported and imported:
//
//   {
//     groups:  [{ id, name, parent?, color?, automatic? }],
//     hosts:   { [alias]: { group?, color?, favorite?, label?, folders?, folderColors? } },
//     targets: { [alias]: { hostname, user?, port? } }
//   }
//
// Snapshots coming from storage or files are untrusted. `validateSnapshot` rejects
// malformed data and rebuilds the snapshot from an allow-list of fields, so arbitrary
// SSH directives, credentials or unexpected properties can never be carried along.
const crypto = require('crypto');
const { isValidHostAlias, isValidHostname, normalizeConnectionTarget } = require('../ssh/hosts');
const { isPlainObject, isSafeText, pickDefined } = require('../utils/validation');
const { isValidHostIcon, isValidGroupIcon } = require('./host-icons');

const LIMITS = Object.freeze({
    groups: 2000,
    hosts: 10000,
    targets: 10000,
    folders: 2000,
    groupDepth: 32,
    idLength: 150,
    nameLength: 200,
    aliasLength: 255,
    pathLength: 4096,
    noteLength: 2000,
    linkLength: 2048,
    commands: 30,
    commandNameLength: 80,
    commandLength: 1000,
    forwards: 20,
    tags: 20,
    tagDefinitions: 100,
});

const GROUP_FIELDS = ['id', 'name', 'parent', 'color', 'automatic', 'warning', 'icon'];

/** Connection warning levels of a group, shown in windows connected to its hosts. */
const WARNING_LEVELS = ['caution', 'danger'];
const HOST_FIELDS = ['group', 'color', 'favorite', 'label', 'folders', 'folderColors', 'note', 'link', 'commands', 'forwards', 'tags', 'added', 'order', 'icon'];

/** Hex colors, plus the theme color names written by early versions. */
function isValidColor(color) {
    return color === undefined
        || (typeof color === 'string' && /^(#[0-9a-f]{6}|charts\.(blue|green|yellow|orange|red|purple))$/i.test(color));
}

/** Remote folders are POSIX paths, also on Windows servers (`/C:/Users/...`). */
function isValidRemoteFolder(folder) {
    return isSafeText(folder, LIMITS.pathLength) && folder.startsWith('/');
}

/** A free-text note: several lines allowed, other control characters not. */
function isValidNote(note) {
    return typeof note === 'string'
        && note.length <= LIMITS.noteLength
        && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(note);
}

/** A web address to open from the sidebar; only http and https are allowed. */
function isValidLink(link) {
    if (!isSafeText(link, LIMITS.linkLength) || /\s/.test(link)) return false;
    try {
        return ['http:', 'https:'].includes(new URL(link).protocol);
    } catch {
        return false;
    }
}

/** What happens after a saved command ran: stay in the remote shell, or show the result and end. */
const COMMAND_ENDINGS = ['stay', 'close'];

/**
 * Saved commands: `[{ name, command, root?, after? }]`, each a single line. `root` runs the
 * command through sudo; `after` is one of COMMAND_ENDINGS (stay when absent).
 */
function isValidCommandList(commands) {
    return Array.isArray(commands)
        && commands.length <= LIMITS.commands
        && commands.every((entry) => isPlainObject(entry)
            && isSafeText(entry.name, LIMITS.commandNameLength) && entry.name.trim() !== ''
            && isSafeText(entry.command, LIMITS.commandLength) && entry.command.trim() !== ''
            && isOptional(entry.root, (value) => typeof value === 'boolean')
            && isOptional(entry.after, (value) => COMMAND_ENDINGS.includes(value)));
}

/** A tag: lowercase letters, digits and `_ . : + -`, at most 40 characters, e.g. `client:acme`. */
const TAG_PATTERN = /^[a-z0-9_.:+-]{1,40}$/;

function isValidTagList(tags) {
    return Array.isArray(tags) && tags.length <= LIMITS.tags && tags.every((tag) => typeof tag === 'string' && TAG_PATTERN.test(tag))
        && new Set(tags).size === tags.length;
}

/** Tags defined in the settings, with a color: `[{ name, color }]`, names unique. */
function isValidTagDefinitions(definitions) {
    return Array.isArray(definitions)
        && definitions.length <= LIMITS.tagDefinitions
        && definitions.every((entry) => isPlainObject(entry) && typeof entry.name === 'string' && TAG_PATTERN.test(entry.name)
            && typeof entry.color === 'string' && /^#[0-9a-f]{6}$/i.test(entry.color))
        && new Set(definitions.map((entry) => entry.name)).size === definitions.length;
}

const isValidPortNumber = (port) => Number.isInteger(port) && port >= 1 && port <= 65535;

/** Saved port forwards: `[{ name, localPort, remoteHost, remotePort }]`. */
function isValidForwardList(forwards) {
    return Array.isArray(forwards)
        && forwards.length <= LIMITS.forwards
        && forwards.every((entry) => isPlainObject(entry)
            && isSafeText(entry.name, LIMITS.commandNameLength) && entry.name.trim() !== ''
            && isValidPortNumber(entry.localPort)
            && isValidPortNumber(entry.remotePort)
            && isValidHostname(entry.remoteHost));
}

function isOptional(value, check) {
    return value === undefined || check(value);
}

function isValidGroup(group) {
    return isPlainObject(group)
        && isSafeText(group.id, LIMITS.idLength) && group.id !== ''
        && isSafeText(group.name, LIMITS.nameLength) && group.name !== ''
        && isOptional(group.automatic, (value) => typeof value === 'boolean')
        && isValidColor(group.color)
        && isOptional(group.warning, (value) => WARNING_LEVELS.includes(value))
        && isOptional(group.icon, isValidGroupIcon)
        && (group.parent === null || isOptional(group.parent, (value) => isSafeText(value, LIMITS.idLength)));
}

function isValidFolderList(folders) {
    return Array.isArray(folders) && folders.length <= LIMITS.folders && folders.every(isValidRemoteFolder);
}

function isValidFolderColorList(entries) {
    return Array.isArray(entries)
        && entries.length <= LIMITS.folders
        && entries.every((entry) => isPlainObject(entry) && isValidRemoteFolder(entry.path) && isValidColor(entry.color));
}

function isValidHostMetadata(metadata, groupIds) {
    return isPlainObject(metadata)
        && (metadata.group === null || isOptional(metadata.group, (id) => groupIds.has(id)))
        && isValidColor(metadata.color)
        && isOptional(metadata.favorite, (value) => typeof value === 'boolean')
        && isOptional(metadata.label, (value) => isSafeText(value, LIMITS.nameLength))
        && isOptional(metadata.folders, isValidFolderList)
        && isOptional(metadata.folderColors, isValidFolderColorList)
        && isOptional(metadata.note, isValidNote)
        && isOptional(metadata.link, isValidLink)
        && isOptional(metadata.commands, isValidCommandList)
        && isOptional(metadata.forwards, isValidForwardList)
        && isOptional(metadata.tags, isValidTagList)
        && isOptional(metadata.added, (value) => Number.isSafeInteger(value) && value > 0)
        && isOptional(metadata.order, (value) => Number.isSafeInteger(value) && value >= 0)
        && isOptional(metadata.icon, isValidHostIcon);
}

function isValidSnapshotAlias(alias) {
    return isValidHostAlias(alias) && alias.length <= LIMITS.aliasLength;
}

/** Throws if a parent is missing, a cycle exists or nesting is unreasonably deep. */
function assertValidHierarchy(groupsById) {
    for (const group of groupsById.values()) {
        const seen = new Set([group.id]);
        let parent = group.parent;
        while (parent) {
            if (!groupsById.has(parent) || seen.has(parent) || seen.size > LIMITS.groupDepth) {
                throw new Error('Invalid group hierarchy');
            }
            seen.add(parent);
            parent = groupsById.get(parent).parent;
        }
    }
}

/**
 * Validate an untrusted snapshot and return a clean copy containing only known fields.
 * @param {unknown} data
 * @returns {{ groups: object[], hosts: Record<string, object>, targets: Record<string, object> }}
 */
function validateSnapshot(data) {
    const validShape = isPlainObject(data)
        && Array.isArray(data.groups) && data.groups.length <= LIMITS.groups
        && isPlainObject(data.hosts) && Object.keys(data.hosts).length <= LIMITS.hosts
        && isPlainObject(data.targets) && Object.keys(data.targets).length <= LIMITS.targets;
    if (!validShape) throw new Error('Invalid sync data');

    const groupsById = new Map();
    for (const group of data.groups) {
        if (!isValidGroup(group) || groupsById.has(group.id)) throw new Error('Invalid group');
        groupsById.set(group.id, group);
    }
    assertValidHierarchy(groupsById);
    const groups = data.groups.map((group) => pickDefined(group, GROUP_FIELDS));

    const hosts = {};
    for (const [alias, metadata] of Object.entries(data.hosts)) {
        if (!isValidSnapshotAlias(alias) || !isValidHostMetadata(metadata, groupsById)) {
            throw new Error('Invalid host metadata');
        }
        hosts[alias] = pickDefined(metadata, HOST_FIELDS);
        if (metadata.commands) {
            hosts[alias].commands = metadata.commands.map((entry) => pickDefined(entry, ['name', 'command', 'root', 'after']));
        }
        if (metadata.forwards) {
            hosts[alias].forwards = metadata.forwards.map((entry) => pickDefined(entry, ['name', 'localPort', 'remoteHost', 'remotePort']));
        }
        if (metadata.tags) hosts[alias].tags = [...metadata.tags];
        if (metadata.folderColors) {
            hosts[alias].folderColors = metadata.folderColors.map((entry) => pickDefined(entry, ['path', 'color']));
        }
    }

    const targets = {};
    for (const [alias, target] of Object.entries(data.targets)) {
        if (!isValidSnapshotAlias(alias)) throw new Error('Invalid SSH target');
        targets[alias] = normalizeConnectionTarget(target);
    }

    // Tag definitions are optional and only included when there are any, so snapshots
    // without tags stay identical to those of earlier versions.
    if (data.tags !== undefined && !isValidTagDefinitions(data.tags)) throw new Error('Invalid tags');
    const tags = (data.tags || []).map((entry) => ({ name: entry.name, color: entry.color.toLowerCase() }));
    return { groups, hosts, targets, ...(tags.length ? { tags } : {}) };
}

/** Sort object keys recursively so equal data always serializes identically. */
function canonicalize(value) {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
    }
    return value;
}

/** Stable SHA-256 of any JSON value, independent of object key order. */
function hashSnapshot(value) {
    return crypto.createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}

module.exports = { LIMITS, WARNING_LEVELS, COMMAND_ENDINGS, validateSnapshot, hashSnapshot, isValidColor, isValidRemoteFolder, isValidNote, isValidLink, isValidCommandList, isValidForwardList, isValidTagList, isValidTagDefinitions, TAG_PATTERN };
