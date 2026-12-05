'use strict';
// Tag definitions (name + color, managed in the settings) and tags on hosts.
// Pure operations on the organizer data; persisting is the caller's job.
const { isValidTagDefinitions, LIMITS, TAG_PATTERN } = require('./snapshot');

/**
 * Validate the tag list posted by the settings page. Each entry may carry `previous`, its
 * name before editing, so a rename can be applied to the hosts.
 * @returns {{ name: string, color: string, previous?: string }[]}
 */
function requireTagDefinitions(value) {
    if (!Array.isArray(value)) throw new Error('Invalid tag list');
    const entries = value.map((entry) => ({
        name: String(entry?.name ?? '').trim().replace(/^#/, '').toLowerCase(),
        color: String(entry?.color ?? '').toLowerCase(),
        ...(typeof entry?.previous === 'string' && TAG_PATTERN.test(entry.previous) ? { previous: entry.previous } : {}),
    })).filter((entry) => entry.name);
    if (!isValidTagDefinitions(entries.map(({ name, color }) => ({ name, color })))) {
        throw new Error('Tag names use letters, digits and _ . : + - (at most 40 characters), each name once, at most ' + LIMITS.tagDefinitions + ' tags');
    }
    return entries;
}

/**
 * Replace the tag definitions. Renamed tags are renamed on every host; removed tags are
 * removed from every host.
 */
function saveTagDefinitions(organizer, entries) {
    const renames = new Map(entries.filter((entry) => entry.previous && entry.previous !== entry.name).map((entry) => [entry.previous, entry.name]));
    const kept = new Set(entries.map((entry) => entry.previous || entry.name));
    const removed = new Set(organizer.tags.map((tag) => tag.name).filter((name) => !kept.has(name)));
    for (const metadata of Object.values(organizer.hosts)) {
        if (!metadata.tags) continue;
        const tags = [...new Set(metadata.tags.filter((tag) => !removed.has(tag)).map((tag) => renames.get(tag) || tag))];
        if (tags.length) metadata.tags = tags;
        else delete metadata.tags;
    }
    organizer.tags = entries.map(({ name, color }) => ({ name, color }));
}

/**
 * Add or remove a tag on hosts. With several hosts: if all have the tag it is removed from
 * all, otherwise added to all.
 */
function toggleTag(organizer, aliases, name) {
    if (!TAG_PATTERN.test(name)) throw new Error('Invalid tag');
    const hosts = aliases.map((alias) => {
        if (!Object.hasOwn(organizer.hosts, alias)) organizer.hosts[alias] = {};
        return organizer.hosts[alias];
    });
    const remove = hosts.every((metadata) => (metadata.tags || []).includes(name));
    for (const metadata of hosts) {
        const tags = new Set(metadata.tags || []);
        if (remove) tags.delete(name);
        else tags.add(name);
        if (tags.size > LIMITS.tags) throw new Error('A host can have at most ' + LIMITS.tags + ' tags');
        if (tags.size) metadata.tags = [...tags];
        else delete metadata.tags;
    }
}

/** How many hosts use each tag. */
function tagUsage(organizer) {
    const counts = {};
    for (const metadata of Object.values(organizer.hosts)) {
        for (const tag of metadata.tags || []) counts[tag] = (counts[tag] || 0) + 1;
    }
    return counts;
}

module.exports = { requireTagDefinitions, saveTagDefinitions, toggleTag, tagUsage };
