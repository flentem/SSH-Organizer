'use strict';
// Validation of values typed by the user in sidebar forms and input boxes.
// Each function returns the normalized value or throws an Error with a readable message.
const { hasControlCharacters } = require('../utils/validation');
const { LIMITS } = require('./snapshot');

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

module.exports = { HEX_COLOR, requireGroupName, requireDisplayName, isRemoteFolderInput, requireRemoteFolder, requireColorOrNull };
