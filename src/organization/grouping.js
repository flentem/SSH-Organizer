'use strict';
// Pure operations on the organizer data `{ groups, hosts }`.
// They mutate the object they receive; persisting it is the caller's job.

const UNNAMED_GROUP = 'Unnamed group';

/** Return the metadata object of a host, creating it when missing. */
function ensureHost(organizer, alias) {
    if (!Object.hasOwn(organizer.hosts, alias)) organizer.hosts[alias] = {};
    return organizer.hosts[alias];
}

function findGroup(organizer, id) {
    return organizer.groups.find((group) => group.id === id);
}

/** Human-readable path of a group, e.g. `Production / Web`. */
function groupPath(organizer, group) {
    const names = [];
    const seen = new Set();
    let current = group;
    while (current && !seen.has(current.id)) {
        seen.add(current.id);
        names.unshift(current.name);
        current = current.parent ? findGroup(organizer, current.parent) : null;
    }
    return names.join(' / ');
}

/**
 * True for groups the extension created while dragging and that the user never renamed.
 * Only these are dissolved automatically; a manually named group is always preserved.
 */
function isDissolvableGroup(organizer, group) {
    return Boolean(group?.automatic)
        && group.name === UNNAMED_GROUP
        && !organizer.groups.some((child) => child.parent === group.id);
}

/**
 * Walk up from `startGroupId` and dissolve automatic groups that are left with at most
 * one host. The remaining host moves to the parent level. Stops at `stopAtGroupId`.
 */
function dissolveEmptyAutomaticGroups(organizer, startGroupId, stopAtGroupId) {
    let currentId = startGroupId;
    while (currentId && currentId !== stopAtGroupId) {
        const group = findGroup(organizer, currentId);
        if (!isDissolvableGroup(organizer, group)) break;
        const remainingHosts = Object.values(organizer.hosts).filter((metadata) => metadata.group === group.id);
        if (remainingHosts.length > 1) break;
        for (const metadata of remainingHosts) metadata.group = group.parent || null;
        organizer.groups = organizer.groups.filter((candidate) => candidate.id !== group.id);
        currentId = group.parent;
    }
}

/**
 * Move a host to a group, to the top level, or into a new group together with another host.
 *
 * @param {{ groups: object[], hosts: object }} organizer
 * @param {string} alias the host being moved
 * @param {null | { type: 'group', id: string } | { type: 'host', host: string }} target
 *   null moves to the top level; a host target creates an unnamed group containing both hosts
 *   at the target host's current level.
 * @param {() => string} createId
 * @param {boolean} [dissolve=true] dissolve automatic groups that become (nearly) empty
 * @returns {string | null} the id of a newly created group, if any
 */
function moveHost(organizer, alias, target, createId, dissolve = true) {
    const previousGroup = ensureHost(organizer, alias).group || null;
    let destination = target?.id || null;
    let createdGroup = null;

    if (target?.type === 'host') {
        if (alias === target.host) return null;
        const targetMetadata = ensureHost(organizer, target.host);
        const parent = targetMetadata.group || null;
        // Both hosts already share a group: grouping them again would change nothing.
        if (parent && parent === previousGroup) return null;
        createdGroup = createId();
        organizer.groups.push({ id: createdGroup, name: UNNAMED_GROUP, parent, automatic: true });
        targetMetadata.group = createdGroup;
        destination = createdGroup;
    }

    ensureHost(organizer, alias).group = destination;
    if (dissolve) dissolveEmptyAutomaticGroups(organizer, previousGroup, destination);
    return createdGroup;
}

/** Remove a host's organizer metadata, dissolving an automatic group it leaves behind. */
function forgetHost(organizer, alias, dissolve = true) {
    if (!Object.hasOwn(organizer.hosts, alias)) return;
    moveHost(organizer, alias, null, () => '', dissolve);
    delete organizer.hosts[alias];
}

/** Remove a group. Its hosts and subgroups move up to its parent. */
function removeGroup(organizer, groupId) {
    const group = findGroup(organizer, groupId);
    if (!group) return;
    const parent = group.parent || null;
    for (const metadata of Object.values(organizer.hosts)) {
        if (metadata.group === group.id) metadata.group = parent;
    }
    for (const child of organizer.groups) {
        if (child.parent === group.id) child.parent = parent;
    }
    organizer.groups = organizer.groups.filter((candidate) => candidate !== group);
}

function renameGroup(organizer, groupId, name) {
    const group = findGroup(organizer, groupId);
    if (!group) throw new Error('Group no longer exists');
    group.name = name;
    // A renamed group is a deliberate group and must not be dissolved automatically.
    delete group.automatic;
}

function addRemoteFolder(organizer, alias, folder) {
    const metadata = ensureHost(organizer, alias);
    metadata.folders = [...new Set([...(metadata.folders || []), folder])];
}

function removeRemoteFolder(organizer, alias, folder) {
    const metadata = ensureHost(organizer, alias);
    metadata.folders = (metadata.folders || []).filter((candidate) => candidate !== folder);
    metadata.folderColors = (metadata.folderColors || []).filter((entry) => entry.path !== folder);
}

/**
 * Set or clear (`undefined`) the icon color of a group, host or remote folder node.
 * @param {{ type: 'group' | 'host' | 'folder', id?: string, host?: string, folder?: string }} node
 */
function setNodeColor(organizer, node, color) {
    if (node.type === 'group') {
        const group = findGroup(organizer, node.id);
        if (group) group.color = color;
        return;
    }
    const metadata = ensureHost(organizer, node.host);
    if (node.type === 'host') {
        metadata.color = color;
        return;
    }
    metadata.folderColors = (metadata.folderColors || []).filter((entry) => entry.path !== node.folder);
    if (color) metadata.folderColors.push({ path: node.folder, color });
}

/** Set or (with undefined) remove the own icon of a host or group. */
function setNodeIcon(organizer, node, icon) {
    if (node.type === 'group') {
        const group = findGroup(organizer, node.id);
        if (!group) return;
        if (icon) group.icon = icon;
        else delete group.icon;
        return;
    }
    const metadata = ensureHost(organizer, node.host);
    if (icon) metadata.icon = icon;
    else delete metadata.icon;
}

/** Every host alias in a group or its subgroups. */
function hostsInGroup(organizer, groupId, aliases) {
    return aliases.filter((alias) => {
        const group = organizer.hosts[alias]?.group;
        return Boolean(group) && isWithinGroup(organizer, group, groupId);
    });
}

/**
 * The connection warning that applies to a host: the nearest group up the hierarchy that
 * has one. @returns {{ level: 'caution' | 'danger', group: object } | null}
 */
function connectionWarningFor(organizer, alias) {
    const seen = new Set();
    let group = findGroup(organizer, organizer.hosts[alias]?.group);
    while (group && !seen.has(group.id)) {
        seen.add(group.id);
        if (group.warning) return { level: group.warning, group };
        group = group.parent ? findGroup(organizer, group.parent) : null;
    }
    return null;
}

/** True when `groupId` is `ancestorId` or one of its subgroups (at any depth). */
function isWithinGroup(organizer, groupId, ancestorId) {
    const seen = new Set();
    let current = findGroup(organizer, groupId);
    while (current && !seen.has(current.id)) {
        if (current.id === ancestorId) return true;
        seen.add(current.id);
        current = current.parent ? findGroup(organizer, current.parent) : null;
    }
    return false;
}

/**
 * Move a group: next to a sibling (`before`/`after` another group), into another group
 * (`inside`, as its last subgroup), or to the end of the top level (`root`). The order of
 * groups with the same parent is their order in `organizer.groups`.
 * @param {{ groups: object[] }} organizer
 * @param {string} groupId
 * @param {{ position: 'before' | 'after' | 'inside' | 'root', targetId?: string }} placement
 * @returns {boolean} whether the group moved
 */
function moveGroup(organizer, groupId, { position, targetId }) {
    const group = findGroup(organizer, groupId);
    if (!group) return false;
    const target = position === 'root' ? null : findGroup(organizer, targetId);
    if (position !== 'root' && (!target || target.id === group.id)) return false;
    // A group cannot be moved into itself or one of its subgroups.
    if (target && isWithinGroup(organizer, target.id, group.id)) return false;

    const parent = position === 'root' ? null : position === 'inside' ? target.id : target.parent || null;
    organizer.groups = organizer.groups.filter((candidate) => candidate !== group);
    group.parent = parent;
    if (position === 'before' || position === 'after') {
        const index = organizer.groups.indexOf(target);
        organizer.groups.splice(position === 'before' ? index : index + 1, 0, group);
    } else {
        organizer.groups.push(group);
    }
    return true;
}

/**
 * Find or create nested groups by name, e.g. ['Customers', 'Acme'].
 * @returns {string | null} id of the innermost group; null for an empty path
 */
function ensureGroupPath(organizer, names, createId) {
    let parent = null;
    for (const name of names) {
        let group = organizer.groups.find((candidate) => (candidate.parent || null) === parent && candidate.name === name);
        if (!group) {
            group = { id: createId(), name, parent };
            organizer.groups.push(group);
        }
        parent = group.id;
    }
    return parent;
}

/** Set (`caution`/`danger`) or clear (null) a group's connection warning. */
function setGroupWarning(organizer, groupId, level) {
    const group = findGroup(organizer, groupId);
    if (!group) return;
    if (level) group.warning = level;
    else delete group.warning;
}

module.exports = {
    moveGroup,
    isWithinGroup,
    ensureGroupPath,
    connectionWarningFor,
    setGroupWarning,
    UNNAMED_GROUP,
    ensureHost,
    findGroup,
    groupPath,
    moveHost,
    forgetHost,
    removeGroup,
    renameGroup,
    addRemoteFolder,
    removeRemoteFolder,
    setNodeColor,
    setNodeIcon,
    hostsInGroup,
};
