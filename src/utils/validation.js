'use strict';
// Small, dependency-free validation helpers shared by the extension host code.

/** Matches ASCII control characters, including newlines and DEL. */
const CONTROL_CHARACTERS = /[\x00-\x1f\x7f]/;

/** Property names that must never become keys of plain lookup objects. */
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** True for a string of at most `maxLength` characters without control characters. */
function isSafeText(value, maxLength) {
    return typeof value === 'string' && value.length <= maxLength && !CONTROL_CHARACTERS.test(value);
}

function hasControlCharacters(value) {
    return CONTROL_CHARACTERS.test(value);
}

/** Copy only the listed keys that are defined on `source`. */
function pickDefined(source, keys) {
    const result = {};
    for (const key of keys) {
        if (source[key] !== undefined) result[key] = source[key];
    }
    return result;
}

/** Returns a trimmed string, or an empty string for any non-string value. */
function trimmedString(value) {
    return typeof value === 'string' ? value.trim() : '';
}

module.exports = { RESERVED_KEYS, isPlainObject, isSafeText, hasControlCharacters, pickDefined, trimmedString };
