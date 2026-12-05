'use strict';
// Validation of values typed by the user in sidebar forms and input boxes.
// Each function returns the normalized value or throws an Error with a readable message.
const { hasControlCharacters } = require('../utils/validation');
const { LIMITS, isValidNote, isValidLink, isValidTagList } = require('./snapshot');

const MAX_NAME_LENGTH = 150;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function requireGroupName(value) {
    if (typeof value !== 'string' || !value.trim() || value.length > MAX_NAME_LENGTH || hasControlCharacters(value)) {
        throw new Error('Enter a valid group name');
    }
    return value.trim();
}

/** Display names may be empty, which restores the alias as the label. */
function requireDisplayName(value) {
    if (typeof value !== 'string' || value.length > MAX_NAME_LENGTH || hasControlCharacters(value)) throw new Error('Invalid name');
    return value.trim();
}

function isRemoteFolderInput(value) {
    return typeof value === 'string' && value.startsWith('/') && !hasControlCharacters(value) && value.length <= LIMITS.pathLength;
}

function requireRemoteFolder(value) {
    if (!isRemoteFolderInput(value)) throw new Error('Enter an absolute folder path');
    return value;
}

/** A `#RRGGBB` color, or null to reset to the inherited/default color. */
function requireColorOrNull(value) {
    if (value !== null && !(typeof value === 'string' && HEX_COLOR.test(value))) throw new Error('Invalid HEX color');
    return value;
}

/** A host note from a form; an empty note removes it. @returns {string | undefined} */
function requireNote(value) {
    if (value === undefined || value === null) return undefined;
    const note = typeof value === 'string' ? value.replace(/\s+$/, '') : value;
    if (!isValidNote(note)) throw new Error('Notes can have at most 2000 characters');
    return note || undefined;
}

/** A host link from a form; an empty link removes it. @returns {string | undefined} */
function requireLink(value) {
    const link = typeof value === 'string' ? value.trim() : value;
    if (link === '' || link === undefined || link === null) return undefined;
    if (!isValidLink(link)) throw new Error('Enter a web address starting with https:// or http://');
    return link;
}

/**
 * Tags typed in a form, separated by commas or spaces: lowercased, `#` removed, duplicates
 * dropped. @returns {string[]}
 */
function requireTags(value) {
    if (value === undefined || value === null) return [];
    if (typeof value !== 'string') throw new Error('Invalid tags');
    const tags = [...new Set(value.split(/[\s,]+/).map((tag) => tag.replace(/^#/, '').toLowerCase()).filter(Boolean))];
    if (!isValidTagList(tags)) throw new Error('Tags use letters, digits and _ . : + - (at most 40 characters, 20 tags)');
    return tags;
}

module.exports = { requireTags, requireNote, requireLink, HEX_COLOR, requireGroupName, requireDisplayName, isRemoteFolderInput, requireRemoteFolder, requireColorOrNull };
