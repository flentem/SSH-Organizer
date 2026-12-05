'use strict';
// Builds the rows displayed in the sidebar from the organizer data.
//
// Node descriptors identify what a row represents:
//   { type: 'favorites' } | { type: 'recent' } | { type: 'group', id } | { type: 'host', host } | { type: 'folder', host, folder }
//
// Each row gets a stable id derived from its descriptor. The same host can appear twice
// (in Favorites and in its group); both rows share an id on purpose, so actions and
// expansion state behave identically for either row.
const { groupPath } = require('./grouping');
const { hostComparator } = require('./host-order');

const MAX_DEPTH = 32;
const MAX_ROWS = 12000;
/** Hosts shown in the Recent section. */
const RECENT_SHOWN = 5;

/** Stable row id, e.g. `["host","web-1",""]`. */
function nodeId(node) {
    return JSON.stringify([node.type, node.host || node.id || '', node.folder || '']);
}

/**
 * @typedef {object} HostCatalog
 * @property {string[]} aliases every host to display (local SSH aliases, organized and synchronized hosts)
 * @property {Set<string>} localAliases aliases present in the local SSH configuration
 * @property {Record<string, object>} localTargets connection details from the local SSH configuration
 * @property {Record<string, object>} remoteTargets connection details received through synchronization
 */

/** Key file and jump host for the edit form, without internal bookkeeping. */
function pickSshOptions(options) {
    if (!options) return {};
    return { identityFile: options.identityFile, proxyJump: options.proxyJump, multipleIdentityFiles: options.identityFileCount > 1 };
}

/**
 * Resolve the icon color of a node: its own color first, then (for folders) the host color,
 * then, if enabled, the nearest colored ancestor group.
 */
function resolveColor(organizer, node, inheritColors) {
    const metadata = organizer.hosts[node.host] || {};
    const findGroup = (id) => organizer.groups.find((group) => group.id === id);
    let group = node.type === 'group' ? findGroup(node.id) : findGroup(metadata.group);

    let ownColor;
    if (node.type === 'folder') ownColor = (metadata.folderColors || []).find((entry) => entry.path === node.folder)?.color;
    else if (node.type === 'host') ownColor = metadata.color;
    if (ownColor) return ownColor;
    if (node.type === 'folder' && metadata.color) return metadata.color;
    if (!inheritColors) return node.type === 'group' ? group?.color : undefined;

    const seen = new Set();
    while (group && !seen.has(group.id)) {
        seen.add(group.id);
        if (group.color) return group.color;
        group = findGroup(group.parent);
    }
    return undefined;
}

/**
 * @param {object} options
 * @param {{ groups: object[], hosts: object }} options.organizer
 * @param {HostCatalog} options.catalog
 * @param {string} options.filter lower-case search text; empty shows the full hierarchy
 * @param {{ favorites: boolean, showRecent?: boolean, inheritColors: boolean, sortHosts?: string }} options.preferences
 * @param {string[]} [options.recentHosts] recently connected aliases, most recent first
 * @param {Record<string, number>} [options.lastConnected] alias -> time of the last connection
 * @param {Set<string>} [options.openAliases] hosts with a VS Code window open on this computer
 * @param {(alias: string) => 'up' | 'down' | undefined} [options.reachability] result of the optional reachability check
 * @returns {{ rows: object[], nodesById: Map<string, object> }}
 */
function buildSidebarRows({ organizer, catalog, filter, preferences, recentHosts = [], lastConnected = {}, openAliases = new Set(), reachability = () => undefined }) {
    const metadataOf = (alias) => organizer.hosts[alias] || {};
    const displayName = (alias) => metadataOf(alias).label || alias;
    const compareHosts = hostComparator(preferences.sortHosts || 'name', metadataOf, displayName, catalog.configPositions || new Map());
    const sortHosts = (aliases) => aliases.sort(compareHosts);

    // "#php8 #acme web": every #tag must match one of the host's tags (exactly when such a tag
    // exists, otherwise as a prefix while typing), and the remaining text the usual fields.
    const words = (filter || '').split(/\s+/).filter(Boolean);
    const tagTokens = words.filter((word) => word.startsWith('#') && word.length > 1).map((word) => word.slice(1));
    const textFilter = words.filter((word) => !word.startsWith('#')).join(' ');
    const knownTags = new Set([...(organizer.tags || []).map((tag) => tag.name), ...Object.values(organizer.hosts).flatMap((metadata) => metadata.tags || [])]);
    const tagsMatch = (alias) => tagTokens.every((token) => (metadataOf(alias).tags || [])
        .some((tag) => (knownTags.has(token) ? tag === token : tag.startsWith(token))));

    const hostMatches = (alias) => {
        if (!filter) return true;
        if (!tagsMatch(alias)) return false;
        if (!textFilter) return true;
        const searchable = [
            alias,
            catalog.localTargets[alias]?.hostname,
            catalog.remoteTargets[alias]?.hostname,
            metadataOf(alias).label,
            metadataOf(alias).note,
            ...(metadataOf(alias).tags || []),
            metadataOf(alias).link,
            ...(metadataOf(alias).folders || []),
        ];
        return searchable.some((value) => String(value || '').toLowerCase().includes(textFilter));
    };
    const groupPathMatches = (alias) => {
        const group = organizer.groups.find((candidate) => candidate.id === metadataOf(alias).group);
        return Boolean(group) && Boolean(textFilter) && tagsMatch(alias) && groupPath(organizer, group).toLowerCase().includes(textFilter);
    };

    function childrenOf(node) {
        if (node.type === 'host') {
            return (metadataOf(node.host).folders || []).map((folder) => ({ type: 'folder', host: node.host, folder }));
        }
        if (node.type === 'folder') return [];
        if (node.type === 'recent') {
            return recentHosts.filter((alias) => catalog.aliases.includes(alias)).slice(0, RECENT_SHOWN)
                .map((host) => ({ type: 'host', host }));
        }
        if (node.type === 'favorites') {
            return sortHosts(catalog.aliases.filter((alias) => metadataOf(alias).favorite && hostMatches(alias)))
                .map((host) => ({ type: 'host', host }));
        }
        // Group or root: subgroups first (in creation order), then hosts sorted by name.
        const parent = node.type === 'group' ? node.id : null;
        const groups = organizer.groups
            .filter((group) => (group.parent || null) === parent)
            .map((group) => ({ type: 'group', id: group.id }));
        const hosts = sortHosts(catalog.aliases.filter((alias) => (metadataOf(alias).group || null) === parent))
            .map((host) => ({ type: 'host', host }));
        return [...groups, ...hosts];
    }

    function topLevelNodes() {
        // Searching shows a flat list of matching hosts, including hosts whose group path matches.
        if (filter) {
            return sortHosts(catalog.aliases.filter((alias) => hostMatches(alias) || groupPathMatches(alias)))
                .map((host) => ({ type: 'host', host }));
        }
        const showFavorites = preferences.favorites && catalog.aliases.some((alias) => metadataOf(alias).favorite);
        const showRecent = preferences.showRecent !== false && recentHosts.some((alias) => catalog.aliases.includes(alias));
        return [
            ...(showFavorites ? [{ type: 'favorites' }] : []),
            ...(showRecent ? [{ type: 'recent' }] : []),
            ...childrenOf({ type: 'root' }),
        ];
    }

    function labelOf(node) {
        if (node.type === 'group') return organizer.groups.find((group) => group.id === node.id)?.name || '';
        if (node.type === 'favorites') return 'Favorites';
        if (node.type === 'recent') return 'Recent';
        if (node.type === 'host') return displayName(node.host);
        return node.folder;
    }

    const nodesById = new Map();
    let rowCount = 0;

    function buildRow(node, depth) {
        if (depth > MAX_DEPTH || rowCount >= MAX_ROWS) return null;
        rowCount++;
        const id = nodeId(node);
        nodesById.set(id, node);
        const isHost = node.type === 'host';
        const metadata = isHost ? metadataOf(node.host) : {};
        let groupId = null;
        if (isHost) groupId = metadata.group || null;
        else if (node.type === 'group') groupId = node.id;
        return {
            id,
            key: id,
            type: node.type,
            label: labelOf(node),
            description: isHost && metadata.label ? node.host : '',
            alias: isHost ? node.host : undefined,
            note: isHost ? metadata.note : undefined,
            commands: isHost ? metadata.commands : undefined,
            forwards: isHost ? metadata.forwards : undefined,
            tags: isHost ? metadata.tags : undefined,
            lastConnected: isHost ? lastConnected[node.host] : undefined,
            openWindow: isHost && openAliases.has(node.host),
            reachable: isHost ? reachability(node.host) : undefined,
            link: isHost ? metadata.link : undefined,
            target: isHost ? (catalog.localTargets[node.host] || catalog.remoteTargets[node.host] || {}) : undefined,
            sshOptions: isHost ? pickSshOptions(catalog.localOptions?.[node.host]) : undefined,
            missing: isHost && !catalog.localAliases.has(node.host) && Boolean(catalog.remoteTargets[node.host]),
            color: resolveColor(organizer, node, preferences.inheritColors),
            warning: node.type === 'group' ? organizer.groups.find((group) => group.id === node.id)?.warning : undefined,
            groupId,
            children: childrenOf(node).map((child) => buildRow(child, depth + 1)).filter(Boolean),
        };
    }

    const rows = topLevelNodes().map((node) => buildRow(node, 0)).filter(Boolean);
    return { rows, nodesById };
}

module.exports = { buildSidebarRows, nodeId, resolveColor };
