'use strict';
// Actions applied to several selected sidebar rows at once.
// The sidebar provider has already checked that every row exists and supports the action.
const crypto = require('crypto');
const grouping = require('../organization/grouping');
const { requireColorOrNull, requireTags } = require('../organization/user-input');
const { LIMITS } = require('../organization/snapshot');
const { executeCommand, confirmModal } = require('./command-helpers');
const { formatAsSshConfig } = require('./copy-commands');

/** Opening more windows or terminals than this at once asks first. */
const OPEN_WITHOUT_ASKING = 5;

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('../app').OrganizerApp} app
 * @param {{ deleteHosts: (aliases: string[]) => Promise<void> }} hosts
 * @returns {(action: string, nodes: object[], value: unknown) => Promise<void>}
 */
function createBulkActionHandler(vscode, app, hosts) {
    const hostAliases = (nodes) => nodes.filter((node) => node.type === 'host').map((node) => node.host);

    async function openEach(action, nodes, what) {
        if (nodes.length > OPEN_WITHOUT_ASKING
            && !await confirmModal(vscode, 'Open ' + nodes.length + ' ' + what + '?', 'Open ' + nodes.length)) return;
        for (const node of nodes) await executeCommand(vscode, action, node);
    }

    const handlers = {
        open: (nodes) => openEach('open', nodes, 'new windows'),

        openTerminal: (nodes) => openEach('openTerminal', nodes, 'terminals'),

        async move(nodes, groupId) {
            if (groupId !== null && !app.store.readOrganizer().groups.some((group) => group.id === groupId)) throw new Error('Unknown group');
            const target = groupId === null ? null : { type: 'group', id: groupId };
            const { dissolve } = app.store.readDragSettings();
            await app.updateOrganizer((organizer) => {
                for (const alias of hostAliases(nodes)) grouping.moveHost(organizer, alias, target, crypto.randomUUID, dissolve);
            });
        },

        /** If every host is a favorite, remove them all; otherwise make them all favorites. */
        async favorite(nodes) {
            const aliases = hostAliases(nodes);
            await app.updateOrganizer((organizer) => {
                const makeFavorite = !aliases.every((alias) => organizer.hosts[alias]?.favorite);
                for (const alias of aliases) grouping.ensureHost(organizer, alias).favorite = makeFavorite;
            });
        },

        async addTags(nodes, value) {
            const tags = requireTags(value);
            if (!tags.length) throw new Error('Enter at least one tag');
            await app.updateOrganizer((organizer) => {
                for (const alias of hostAliases(nodes)) {
                    const metadata = grouping.ensureHost(organizer, alias);
                    const combined = [...new Set([...(metadata.tags || []), ...tags])];
                    if (combined.length > LIMITS.tags) throw new Error('A host can have at most ' + LIMITS.tags + ' tags');
                    metadata.tags = combined;
                }
            });
        },

        async removeTags(nodes, value) {
            const tags = requireTags(value);
            await app.updateOrganizer((organizer) => {
                for (const alias of hostAliases(nodes)) {
                    const metadata = organizer.hosts[alias];
                    if (!metadata?.tags) continue;
                    metadata.tags = metadata.tags.filter((tag) => !tags.includes(tag));
                    if (!metadata.tags.length) delete metadata.tags;
                }
            });
        },

        async color(nodes, value) {
            const color = requireColorOrNull(value) || undefined;
            await app.updateOrganizer((organizer) => {
                for (const node of nodes) grouping.setNodeColor(organizer, node, color);
            });
        },

        async forgetHost(nodes) {
            const aliases = hostAliases(nodes);
            const confirmed = await confirmModal(vscode, 'Reset the organization (group, color, name, favorite and folders) of '
                + aliases.length + ' hosts? Their SSH entries are not changed.', 'Reset');
            if (!confirmed) return;
            const { dissolve } = app.store.readDragSettings();
            await app.updateOrganizer((organizer) => {
                for (const alias of aliases) grouping.forgetHost(organizer, alias, dissolve);
            });
        },

        deleteHost: (nodes) => hosts.deleteHosts(hostAliases(nodes)),

        async copyAsSshConfig(nodes) {
            const { text, count } = formatAsSshConfig(app, nodes);
            if (!count) throw new Error('No hosts with connection details to copy');
            await vscode.env.clipboard.writeText(text);
            vscode.window.setStatusBarMessage('$(check) Copied ' + count + ' hosts as SSH config', 3000);
        },

        async removeFolder(nodes) {
            await app.updateOrganizer((organizer) => {
                for (const node of nodes) grouping.removeRemoteFolder(organizer, node.host, node.folder);
            });
        },

        async deleteGroup(nodes) {
            const confirmed = await confirmModal(vscode, 'Remove ' + nodes.length + ' groups? Their hosts and subgroups move to the parent level.', 'Remove');
            if (!confirmed) return;
            await app.updateOrganizer((organizer) => {
                for (const node of nodes) grouping.removeGroup(organizer, node.id);
            });
        },
    };

    return async (action, nodes, value) => {
        if (!Object.hasOwn(handlers, action)) throw new Error('Unsupported action');
        await handlers[action](nodes, value === undefined ? null : value);
    };
}

module.exports = { createBulkActionHandler, OPEN_WITHOUT_ASKING };
