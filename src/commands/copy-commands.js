'use strict';
// Copying a host's details or a folder path to the clipboard.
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

    registerCommand(vscode, context, 'copyPath', async (node) => {
        if (node?.type !== 'folder') return;
        await copy(node.folder, 'path');
    });
}

module.exports = { registerCopyCommands, formatSshCommand };
