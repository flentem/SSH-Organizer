'use strict';
// The set of hosts the sidebar displays, merged from three sources.
const { decodeRemoteAuthorityHost, isValidHostAlias } = require('../ssh/hosts');

/** Plain aliases only: skip invalid names and Remote - SSH hex-encoded authorities. */
function isDisplayableAlias(alias) {
    return isValidHostAlias(alias) && decodeRemoteAuthorityHost(alias) === alias;
}

/**
 * @param {object} sources
 * @param {string[]} sources.sshAliases aliases from the local SSH configuration
 * @param {Record<string, object>} sources.organizedHosts organizer metadata by alias
 * @param {Record<string, object>} sources.remoteTargets targets received through synchronization
 * @param {Record<string, object>} sources.localTargets targets from the local SSH configuration
 * @param {Record<string, object>} [sources.localOptions] key file and jump host from the local SSH configuration
 * @param {Record<string, object>} [sources.disabledHosts] hosts disabled in the local SSH configuration, with their targets
 * @param {(file: string) => boolean} [sources.keyFileExists] whether a key file exists on this computer
 * @returns {import('./tree').HostCatalog}
 */
function buildHostCatalog({ sshAliases, organizedHosts, remoteTargets, localTargets, localOptions = {}, disabledHosts = {}, keyFileExists }) {
    const aliases = new Set();
    for (const alias of sshAliases) {
        if (decodeRemoteAuthorityHost(alias) === alias) aliases.add(alias);
    }
    const localAliases = new Set(sshAliases);
    const disabledAliases = new Set(Object.keys(disabledHosts).filter((alias) => !localAliases.has(alias) && isDisplayableAlias(alias)));
    for (const alias of [...Object.keys(organizedHosts), ...Object.keys(remoteTargets), ...disabledAliases]) {
        if (isDisplayableAlias(alias)) aliases.add(alias);
    }
    // Hosts whose key file (IdentityFile) is not on this computer, e.g. after synchronizing.
    // Paths with OpenSSH tokens (%d, %u, ...) cannot be checked and count as present.
    const missingKeys = new Map();
    if (keyFileExists) {
        for (const [alias, options] of Object.entries(localOptions)) {
            const file = options?.identityFile;
            if (file && options.identityFileCount === 1 && !file.includes('%') && !keyFileExists(file)) missingKeys.set(alias, file);
        }
    }
    return {
        aliases: [...aliases],
        localAliases,
        /** Hosts disabled in the local SSH configuration (shown greyed out). */
        disabledAliases,
        disabledTargets: Object.fromEntries([...disabledAliases].filter((alias) => disabledHosts[alias]?.hostname).map((alias) => [alias, disabledHosts[alias]])),
        /** alias -> key file that does not exist on this computer. */
        missingKeys,
        /** Position of each alias in the SSH configuration, for sorting hosts without a creation date. */
        configPositions: new Map(sshAliases.map((alias, index) => [alias, index])),
        localTargets,
        localOptions,
        remoteTargets,
    };
}

module.exports = { buildHostCatalog };
