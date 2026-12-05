'use strict';
// Copying a host's details or a folder path to the clipboard.
const { findGroup, groupPath, isWithinGroup } = require('../organization/grouping');
const { formatHostBlock } = require('../ssh/config-writer');
const { registerCommand, pickHost } = require('./command-helpers');

const DEFAULT_SSH_PORT = 22;

/**
 * An `ssh` command line that works without this computer's SSH configuration,
 * e.g. `ssh -p 2222 deploy@web-01.example.com`. Falls back to the alias without a HostName.
 * @param {string} alias
 * @param {{ hostname?: string, user?: string, port?: number }} [target]
 */
function formatSshCommand(alias, target = {}) {
    if (!target.hostname) return 'ssh ' + alias;
    const parts = ['ssh'];
    if (target.port && target.port !== DEFAULT_SSH_PORT) parts.push('-p', String(target.port));
    parts.push((target.user ? target.user + '@' : '') + target.hostname);
    return parts.join(' ');
}

/**
 * SSH configuration text for hosts and groups, to paste into someone else's ~/.ssh/config.
 * Hosts are listed per group (with the group path as a comment). ProxyJump is included;
 * IdentityFile is not, because key paths are personal.
 * @param {import('../app').OrganizerApp} app
 * @param {object[]} nodes host and group row nodes
 * @returns {{ text: string, count: number }}
 */
function formatAsSshConfig(app, nodes) {
    const organizer = app.store.readOrganizer();
    const catalog = app.catalog();
    const groupIds = nodes.filter((node) => node.type === 'group').map((node) => node.id);
    const aliases = new Set(nodes.filter((node) => node.type === 'host').map((node) => node.host));
    for (const alias of catalog.aliases) {
        const group = organizer.hosts[alias]?.group;
        if (group && groupIds.some((id) => isWithinGroup(organizer, group, id))) aliases.add(alias);
    }

    const pathOf = (alias) => {
        const group = findGroup(organizer, organizer.hosts[alias]?.group);
        return group ? groupPath(organizer, group) : '';
    };
    const sorted = [...aliases].sort((a, b) => pathOf(a).localeCompare(pathOf(b)) || a.localeCompare(b));
    const lines = ['# Exported from SSH Organizer. Add IdentityFile lines for your own keys.', ''];
    let currentPath = null;
    let count = 0;
    for (const alias of sorted) {
        const target = catalog.localTargets[alias] || catalog.remoteTargets[alias];
        if (!target?.hostname) continue;
        if (pathOf(alias) !== currentPath) {
            currentPath = pathOf(alias);
            if (currentPath) lines.push('# ' + currentPath);
        }
        const proxyJump = catalog.localOptions?.[alias]?.proxyJump;
        lines.push(formatHostBlock(alias, target, '\n', proxyJump ? { proxyJump } : {}));
        count++;
    }
    return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n', count };
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 */
function registerCopyCommands(vscode, context, app) {
    const targetOf = (alias) => {
        const catalog = app.catalog();
        return catalog.localTargets[alias] || catalog.remoteTargets[alias] || {};
    };

    async function copy(text, description) {
        await vscode.env.clipboard.writeText(text);
        vscode.window.setStatusBarMessage('$(check) Copied ' + description + ': ' + text, 3000);
    }

    /** Register a host copy command; from the Command Palette it asks for the host. */
    function registerHostCopy(name, description, textOf) {
        registerCommand(vscode, context, name, async (node) => {
            const alias = await pickHost(vscode, app, node);
            if (!alias || !app.hasHost(alias)) return;
            await copy(textOf(alias, targetOf(alias)), description);
        });
    }

    // OpenSSH uses the alias as the hostname when there is no HostName.
    registerHostCopy('copyHostname', 'hostname', (alias, target) => target.hostname || alias);
    registerHostCopy('copyAlias', 'SSH alias', (alias) => alias);
    registerHostCopy('copySshCommand', 'SSH command', formatSshCommand);

    registerCommand(vscode, context, 'copyAsSshConfig', async (node) => {
        if (node?.type !== 'group' && node?.type !== 'host') return;
        await copyAsSshConfig([node]);
    });

    /** Copy hosts and groups (with their subgroups) as SSH configuration. */
    async function copyAsSshConfig(nodes) {
        const { text, count } = formatAsSshConfig(app, nodes);
        if (!count) {
            vscode.window.showInformationMessage('No hosts with connection details to copy.');
            return;
        }
        await vscode.env.clipboard.writeText(text);
        vscode.window.setStatusBarMessage('$(check) Copied ' + count + (count === 1 ? ' host' : ' hosts') + ' as SSH config', 3000);
    }

    registerCommand(vscode, context, 'copyPath', async (node) => {
        if (node?.type !== 'folder') return;
        await copy(node.folder, 'path');
    });
}

module.exports = { registerCopyCommands, formatSshCommand, formatAsSshConfig };
