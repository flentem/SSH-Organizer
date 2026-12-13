'use strict';
// Groups, favorites, display names, colors and remote folder shortcuts.
// These commands only change organizer data; the SSH configuration is never touched.
const crypto = require('crypto');
const grouping = require('../organization/grouping');
const { isValidHostAlias } = require('../ssh/hosts');
const { WARNING_LEVELS } = require('../organization/snapshot');
const { toggleTag } = require('../organization/tags');
const { isValidHostIcon, isValidGroupIcon } = require('../organization/host-icons');
const {
    HEX_COLOR,
    requireGroupName,
    requireDisplayName,
    isRemoteFolderInput,
    requireRemoteFolder,
    requireColorOrNull,
    requireNote,
    requireLink,
} = require('../organization/user-input');
const { registerCommand, confirmModal, pickHost, pickGroup } = require('./command-helpers');

const COLOR_CHOICES = [
    ['Blue', '#60a5fa'],
    ['Green', '#4ade80'],
    ['Yellow', '#facc15'],
    ['Orange', '#fb923c'],
    ['Red', '#f87171'],
    ['Purple', '#c084fc'],
    ['Pink', '#f472b6'],
    ['Cyan', '#22d3ee'],
    ['Gray', '#94a3b8'],
];

/** An icon name for this kind of row, or undefined for null (no own icon). */
function requireIcon(node, value) {
    if (value === null || value === undefined) return undefined;
    const valid = node.type === 'group' ? isValidGroupIcon(value) : isValidHostIcon(value);
    if (!valid) throw new Error('Unknown icon');
    return value === 'folder' ? undefined : value;
}

function newGroup(name, parentNode) {
    return { id: crypto.randomUUID(), name, parent: parentNode?.type === 'group' ? parentNode.id : null };
}

/**
 * Handlers for forms submitted from the sidebar. `node` is the row the form belongs to.
 * @param {import('../app').OrganizerApp} app
 */
function createOrganizationFormHandlers(app) {
    return {
        async addGroup(node, value) {
            const name = requireGroupName(value);
            await app.updateOrganizer((organizer) => organizer.groups.push(newGroup(name, node)));
        },

        async rename(node, value) {
            const name = requireDisplayName(value);
            await app.updateOrganizer((organizer) => {
                if (node.type === 'group') {
                    if (!name) throw new Error('Enter a group name');
                    grouping.renameGroup(organizer, node.id, name);
                } else {
                    grouping.ensureHost(organizer, node.host).label = name;
                }
            });
        },

        async addFolder(node, value) {
            const folder = requireRemoteFolder(value);
            await app.updateOrganizer((organizer) => grouping.addRemoteFolder(organizer, node.host, folder));
        },

        async move(node, value) {
            const organizer = app.store.readOrganizer();
            if (value !== null && !organizer.groups.some((group) => group.id === value)) throw new Error('Unknown group');
            const { dissolve } = app.store.readDragSettings();
            const target = value ? { type: 'group', id: value } : null;
            await app.updateOrganizer((current) => grouping.moveHost(current, node.host, target, crypto.randomUUID, dissolve));
        },

        async color(node, value) {
            const color = requireColorOrNull(value) || undefined;
            await app.updateOrganizer((organizer) => grouping.setNodeColor(organizer, node, color));
        },

        /** Set the icon of a host or group; null returns to the automatic or default icon. */
        async icon(node, value) {
            await app.updateOrganizer((organizer) => grouping.setNodeIcon(organizer, node, requireIcon(node, value)));
        },

        /** Add or remove one tag (from the Tags submenu). */
        async tags(node, value) {
            if (typeof value !== 'string') throw new Error('Invalid tag');
            await app.updateOrganizer((organizer) => toggleTag(organizer, [node.host], value));
        },

        /** Set or clear a group's connection warning. */
        async warning(node, value) {
            if (value !== null && !WARNING_LEVELS.includes(value)) throw new Error('Unknown warning level');
            await app.updateOrganizer((organizer) => grouping.setGroupWarning(organizer, node.id, value));
        },

        /** Save a host's note and link; empty values remove them. */
        async notes(node, value) {
            const note = requireNote(value?.note);
            const link = requireLink(value?.link);
            await app.updateOrganizer((organizer) => {
                const metadata = grouping.ensureHost(organizer, node.host);
                if (note) metadata.note = note;
                else delete metadata.note;
                if (link) metadata.link = link;
                else delete metadata.link;
            });
        },
    };
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 */
function registerOrganizationCommands(vscode, context, app) {
    const register = (name, handler) => registerCommand(vscode, context, name, handler);
    const { window } = vscode;

    register('addGroup', async (node) => {
        const name = await window.showInputBox({ prompt: 'Group name', validateInput: (text) => (text.trim() ? null : 'Enter a name') });
        if (!name) return;
        const groupName = requireGroupName(name);
        await app.updateOrganizer((organizer) => organizer.groups.push(newGroup(groupName, node)));
    });

    register('move', async (node) => {
        const alias = await pickHost(vscode, app, node);
        if (!alias) return;
        const choice = await pickGroup(vscode, app);
        if (!choice) return;
        const { dissolve } = app.store.readDragSettings();
        const target = choice.id ? { type: 'group', id: choice.id } : null;
        await app.updateOrganizer((organizer) => grouping.moveHost(organizer, alias, target, crypto.randomUUID, dissolve));
    });

    register('favorite', async (node) => {
        const alias = await pickHost(vscode, app, node);
        if (!alias) return;
        await app.updateOrganizer((organizer) => {
            const metadata = grouping.ensureHost(organizer, alias);
            metadata.favorite = !metadata.favorite;
        });
    });

    register('rename', async (node) => {
        if (node?.type === 'group') {
            const group = grouping.findGroup(app.store.readOrganizer(), node.id);
            if (!group) return;
            const name = await window.showInputBox({ value: group.name, prompt: 'Group name' });
            if (!name?.trim()) return;
            const groupName = requireGroupName(name);
            await app.updateOrganizer((organizer) => grouping.renameGroup(organizer, node.id, groupName));
            return;
        }
        const alias = await pickHost(vscode, app, node);
        if (!alias) return;
        const current = app.store.readOrganizer().hosts[alias]?.label || alias;
        const label = await window.showInputBox({ value: current, prompt: 'Display name (SSH alias stays unchanged)' });
        if (label === undefined) return;
        const displayName = requireDisplayName(label);
        await app.updateOrganizer((organizer) => {
            grouping.ensureHost(organizer, alias).label = displayName;
        });
    });

    register('color', async (node) => {
        if (!node || !['group', 'host', 'folder'].includes(node.type)) return;
        const choices = [
            { label: 'Inherit / default', value: undefined },
            ...COLOR_CHOICES.map(([label, value]) => ({ label, value })),
            { label: 'Custom hex color…', value: 'custom' },
        ];
        const choice = await window.showQuickPick(choices, { placeHolder: 'Choose icon color' });
        if (!choice) return;
        let color = choice.value;
        if (color === 'custom') {
            color = await window.showInputBox({
                prompt: 'Hex color (#RRGGBB)',
                validateInput: (text) => (HEX_COLOR.test(text) ? null : 'Enter a six-digit hex color'),
            });
            if (color === undefined) return;
        }
        await app.updateOrganizer((organizer) => grouping.setNodeColor(organizer, node, color));
    });

    register('deleteGroup', async (node) => {
        const group = grouping.findGroup(app.store.readOrganizer(), node?.id);
        if (!group) return;
        if (!await confirmModal(vscode, 'Remove group ' + group.name + '? Hosts and subgroups move to its parent.', 'Remove')) return;
        await app.updateOrganizer((organizer) => grouping.removeGroup(organizer, group.id));
    });

    register('addFolder', async (node) => {
        const alias = await pickHost(vscode, app, node);
        if (!alias) return;
        const folder = await window.showInputBox({
            prompt: 'Absolute remote folder path',
            validateInput: (text) => (isRemoteFolderInput(text) ? null : 'Use an absolute path beginning with /'),
        });
        if (!folder) return;
        await app.updateOrganizer((organizer) => grouping.addRemoteFolder(organizer, alias, requireRemoteFolder(folder)));
    });

    register('removeFolder', async (node) => {
        if (node?.type !== 'folder') return;
        await app.updateOrganizer((organizer) => grouping.removeRemoteFolder(organizer, node.host, node.folder));
    });

    register('forgetHost', async (node) => {
        if (!node?.host) return;
        const { dissolve } = app.store.readDragSettings();
        await app.updateOrganizer((organizer) => grouping.forgetHost(organizer, node.host, dissolve));
    });

    // VS Code's menu cannot list the tags, so "Tags…" opens a checklist.
    register('tags', async (node) => {
        const alias = await pickHost(vscode, app, node);
        if (!alias) return;
        const organizer = app.store.readOrganizer();
        const current = organizer.hosts[alias]?.tags || [];
        const names = [...new Set([...organizer.tags.map((tag) => tag.name), ...current])];
        if (!names.length) {
            const choice = await window.showInformationMessage('No tags defined yet. Create them in the settings.', 'Open Tag Settings');
            if (choice) await vscode.commands.executeCommand('sshOrganizer.manageTags');
            return;
        }
        const picked = await window.showQuickPick(names.map((name) => ({ label: name, picked: current.includes(name) })), {
            canPickMany: true,
            placeHolder: 'Tags of ' + alias,
        });
        if (!picked) return;
        await app.updateOrganizer((latest) => {
            const metadata = grouping.ensureHost(latest, alias);
            const tags = picked.map((item) => item.label);
            if (tags.length) metadata.tags = tags;
            else delete metadata.tags;
        });
    });

    register('openLink', async (node) => {
        const alias = await pickHost(vscode, app, node);
        const link = alias && app.store.readOrganizer().hosts[alias]?.link;
        if (!link) throw new Error('This host has no link. Add one with Notes and link.');
        await vscode.env.openExternal(vscode.Uri.parse(requireLink(link)));
    });

    register('addHost', async () => {
        const alias = await window.showInputBox({
            prompt: 'Existing SSH alias (does not modify SSH config)',
            validateInput: (text) => (isValidHostAlias(text) ? null : 'Invalid alias'),
        });
        if (!alias) return;
        await addExistingAlias(app, alias);
    });
}

/** Add an organizer entry for an alias without changing the SSH configuration. */
async function addExistingAlias(app, alias) {
    if (!isValidHostAlias(alias)) throw new Error('Invalid alias');
    await app.updateOrganizer((organizer) => {
        const metadata = grouping.ensureHost(organizer, alias);
        if (!metadata.added) metadata.added = Date.now();
    });
}

module.exports = { registerOrganizationCommands, createOrganizationFormHandlers, addExistingAlias, requireIcon };
