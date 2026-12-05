'use strict';
// The order of hosts in the sidebar: by name, by creation date (newest or oldest first), or
// in a custom order the user sets by dragging.
//
// Creation dates (`added`, milliseconds) are recorded for hosts SSH Organizer creates or
// imports. Older hosts have none; for those, the position in the SSH configuration file is
// used instead (further down usually means added later), and they count as older than any
// host with a date. Custom positions (`order`) are per group.

const SORT_ORDERS = ['name', 'newest', 'oldest', 'custom'];

/**
 * A comparator for aliases.
 * @param {string} sortOrder one of SORT_ORDERS
 * @param {(alias: string) => object} metadataOf organizer metadata of a host
 * @param {(alias: string) => string} displayName
 * @param {Map<string, number>} configPositions position of each alias in the SSH configuration
 */
function hostComparator(sortOrder, metadataOf, displayName, configPositions) {
    const byName = (a, b) => displayName(a).localeCompare(displayName(b));
    // [rank, value]: hosts with a creation date rank highest, then hosts in the SSH config.
    const age = (alias) => {
        const added = metadataOf(alias).added;
        if (Number.isFinite(added)) return [2, added];
        if (configPositions.has(alias)) return [1, configPositions.get(alias)];
        return [0, 0];
    };
    const byAge = (a, b) => {
        const [rankA, valueA] = age(a);
        const [rankB, valueB] = age(b);
        return rankA - rankB || valueA - valueB;
    };
    if (sortOrder === 'newest') return (a, b) => byAge(b, a) || byName(a, b);
    if (sortOrder === 'oldest') return (a, b) => byAge(a, b) || byName(a, b);
    if (sortOrder === 'custom') {
        // Hosts that were never placed come after placed ones, by name.
        const position = (alias) => (Number.isFinite(metadataOf(alias).order) ? metadataOf(alias).order : Infinity);
        return (a, b) => (position(a) - position(b)) || byName(a, b);
    }
    return byName;
}

/**
 * Place `moved` hosts before or after `relativeTo` among `siblings` (the hosts of one group
 * in their current custom order) and renumber that group's custom positions.
 * @param {{ hosts: object }} organizer
 * @param {string[]} siblings
 * @param {string[]} moved
 * @param {{ relativeTo: string, place: 'before' | 'after' }} placement
 */
function placeHosts(organizer, siblings, moved, { relativeTo, place }) {
    const others = siblings.filter((alias) => !moved.includes(alias));
    let index = others.indexOf(relativeTo);
    index = index < 0 ? others.length : index + (place === 'after' ? 1 : 0);
    const ordered = [...others.slice(0, index), ...moved, ...others.slice(index)];
    ordered.forEach((alias, position) => {
        if (!Object.hasOwn(organizer.hosts, alias)) organizer.hosts[alias] = {};
        organizer.hosts[alias].order = position;
    });
}

module.exports = { SORT_ORDERS, hostComparator, placeHosts };
