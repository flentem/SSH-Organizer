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
 * @returns {import('./tree').HostCatalog}
 */
function buildHostCatalog({ sshAliases, organizedHosts, remoteTargets, localTargets, localOptions = {} }) {
    const aliases = new Set();
    for (const alias of sshAliases) {
        if (decodeRemoteAuthorityHost(alias) === alias) aliases.add(alias);
    }
    for (const alias of [...Object.keys(organizedHosts), ...Object.keys(remoteTargets)]) {
        if (isDisplayableAlias(alias)) aliases.add(alias);
    }
    return {
        aliases: [...aliases],
        localAliases: new Set(sshAliases),
        /** Position of each alias in the SSH configuration, for sorting hosts without a creation date. */
        configPositions: new Map(sshAliases.map((alias, index) => [alias, index])),
        localTargets,
        localOptions,
        remoteTargets,
    };
}

module.exports = { buildHostCatalog };
