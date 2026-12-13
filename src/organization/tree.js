'use strict';
// Builds the rows displayed in the sidebar from the organizer data.
//
// Node descriptors identify what a row represents:
//   { type: 'favorites' } | { type: 'recent' } | { type: 'group', id } | { type: 'host', host } | { type: 'folder', host, folder }
//
// Each row gets a stable id derived from its descriptor. The same host can appear twice
// (in Favorites and in its group); both rows share an id on purpose, so actions and
// expansion state behave identically for either row.
const { groupPath, isWithinGroup } = require('./grouping');
const { hostComparator } = require('./host-order');
const { suggestHostIcon, defaultIconColor } = require('./host-icons');
const { detectProvider } = require('./providers');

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
 * @param {(alias: string) => { ms?: number, at?: number } | undefined} [options.reachabilityDetail] answer time of the last check
 * @param {{ tags?: string[], providers?: string[], groups?: string[] }} [options.filters] the filter chips: within a
 *   kind any chip may match, across kinds all must
 * @returns {{ rows: object[], nodesById: Map<string, object>, facets: object }}
 */
function buildSidebarRows({
    organizer, catalog, filter, preferences, recentHosts = [], lastConnected = {}, openAliases = new Set(),
    reachability = () => undefined, reachabilityDetail = () => undefined, filters = {},
}) {
    const metadataOf = (alias) => organizer.hosts[alias] || {};
    const displayName = (alias) => metadataOf(alias).label || alias;
    const targetOf = (alias) => catalog.localTargets[alias] || catalog.remoteTargets[alias] || catalog.disabledTargets?.[alias];
    const providerOf = (alias) => detectProvider(targetOf(alias)?.hostname);
    /** The host's own icon, else one suggested by its names (unless turned off). */
    const iconOf = (alias) => metadataOf(alias).icon
        || (preferences.autoIcons !== false ? suggestHostIcon({ alias, label: metadataOf(alias).label, hostname: targetOf(alias)?.hostname }) : undefined);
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

    // Filter chips: tags, providers and top-level groups.
    const chipTags = (filters.tags || []).filter((tag) => typeof tag === 'string');
    const chipProviders = (filters.providers || []).filter((provider) => typeof provider === 'string');
    const chipGroups = (filters.groups || []).filter((id) => organizer.groups.some((group) => group.id === id));
    const chipsActive = chipTags.length + chipProviders.length + chipGroups.length > 0;
    const chipsMatch = (alias) => (!chipTags.length || (metadataOf(alias).tags || []).some((tag) => chipTags.includes(tag)))
        && (!chipProviders.length || chipProviders.includes(providerOf(alias)))
        && (!chipGroups.length || chipGroups.some((id) => metadataOf(alias).group && isWithinGroup(organizer, metadataOf(alias).group, id)));
    /** The list is flat while searching or filtering. */
    const flat = Boolean(filter) || chipsActive;

    const hostMatches = (alias) => {
        if (!chipsMatch(alias)) return false;
        if (!filter) return true;
        if (!tagsMatch(alias)) return false;
        if (!textFilter) return true;
        const searchable = [
            alias,
            catalog.localTargets[alias]?.hostname,
            catalog.remoteTargets[alias]?.hostname,
            targetOf(alias)?.user,
            providerOf(alias),
            metadataOf(alias).label,
            metadataOf(alias).note,
            ...(metadataOf(alias).tags || []),
            metadataOf(alias).link,
            ...(metadataOf(alias).folders || []),
        ];
        return searchable.some((value) => String(value || '').toLowerCase().includes(textFilter));
    };
    const groupPathMatches = (alias) => {
        if (!chipsMatch(alias)) return false;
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
        if (flat) {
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

    // Number of hosts, and how many are up and down, per group including its subgroups.
    const groupStats = new Map(organizer.groups.map((group) => [group.id, { hosts: 0, up: 0, down: 0, disabled: 0 }]));
    for (const alias of catalog.aliases) {
        const seen = new Set();
        let group = organizer.groups.find((candidate) => candidate.id === metadataOf(alias).group);
        const status = reachability(alias);
        while (group && !seen.has(group.id)) {
            seen.add(group.id);
            const stats = groupStats.get(group.id);
            stats.hosts++;
            if (status === 'up') stats.up++;
            if (status === 'down') stats.down++;
            if (catalog.disabledAliases?.has(alias)) stats.disabled++;
            group = organizer.groups.find((candidate) => candidate.id === group.parent);
        }
    }

    const nodesById = new Map();
    let rowCount = 0;

    function hostFields(alias) {
        const metadata = metadataOf(alias);
        const icon = iconOf(alias);
        const detail = reachabilityDetail(alias);
        return {
            alias,
            note: metadata.note,
            commands: metadata.commands,
            forwards: metadata.forwards,
            tags: metadata.tags,
            lastConnected: lastConnected[alias],
            openWindow: openAliases.has(alias),
            reachable: reachability(alias),
            reachableMs: detail?.ms,
            checkedAt: detail?.at,
            link: metadata.link,
            target: targetOf(alias) || {},
            sshOptions: pickSshOptions(catalog.localOptions?.[alias]),
            missing: !catalog.localAliases.has(alias) && !catalog.disabledAliases?.has(alias) && Boolean(catalog.remoteTargets[alias]),
            disabled: Boolean(catalog.disabledAliases?.has(alias)),
            keyMissing: catalog.missingKeys?.get(alias),
            favorite: Boolean(metadata.favorite),
            icon,
            ownIcon: metadata.icon,
            /** The host's own color, which wins over the icon's color; an inherited one does not. */
            ownColor: metadata.color,
            iconColor: icon ? defaultIconColor(icon) : undefined,
            provider: providerOf(alias),
        };
    }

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
        const group = node.type === 'group' ? organizer.groups.find((candidate) => candidate.id === node.id) : undefined;
        const stats = group ? groupStats.get(group.id) : undefined;
        return {
            id,
            key: id,
            type: node.type,
            label: labelOf(node),
            description: isHost && metadata.label ? node.host : '',
            ...(isHost ? hostFields(node.host) : {}),
            ...(group ? { icon: group.icon, ownIcon: group.icon, hostCount: stats.hosts, upCount: stats.up, downCount: stats.down, disabledCount: stats.disabled } : {}),
            color: resolveColor(organizer, node, preferences.inheritColors),
            warning: group?.warning,
            groupId,
            children: childrenOf(node).map((child) => buildRow(child, depth + 1)).filter(Boolean),
        };
    }

    const rows = topLevelNodes().map((node) => buildRow(node, 0)).filter(Boolean);
    return { rows, nodesById, facets: buildFacets() };

    /** The filter chips with their number of hosts: tags, providers and top-level groups. */
    function buildFacets() {
        const count = (values) => {
            const counts = new Map();
            for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
            return [...counts].map(([name, hosts]) => ({ name, hosts })).sort((a, b) => a.name.localeCompare(b.name));
        };
        const tags = count(catalog.aliases.flatMap((alias) => metadataOf(alias).tags || []));
        const providers = count(catalog.aliases.map(providerOf).filter(Boolean));
        const groups = organizer.groups.filter((group) => !group.parent)
            .map((group) => ({ id: group.id, name: group.name, hosts: groupStats.get(group.id).hosts }))
            .filter((group) => group.hosts > 0);
        return { tags, providers, groups, active: { tags: chipTags, providers: chipProviders, groups: chipGroups } };
    }
}

module.exports = { buildSidebarRows, nodeId, resolveColor };
