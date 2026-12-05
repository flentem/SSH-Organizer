'use strict';
// Saved port forwards per host ("Database: localhost:5432 -> 5432"), started in a terminal
// on this computer with `ssh -N -L`. Closing the terminal stops the forward. They are part
// of the synchronized, encrypted organizer data.
const os = require('os');
const grouping = require('../organization/grouping');
const { isValidForwardList } = require('../organization/snapshot');
const { buildSshTerminalCommand, resolveSshExecutable } = require('../ssh/terminal');
const { registerCommand, pickHost } = require('./command-helpers');

/** Clean up the list posted by the form; empty rows are dropped, ports become numbers. */
function requireForwardList(value) {
    if (!Array.isArray(value)) throw new Error('Invalid port forward list');
    const forwards = value
        .map((entry) => ({
            name: String(entry?.name ?? '').trim(),
            localPort: String(entry?.localPort ?? '').trim(),
            remoteHost: String(entry?.remoteHost ?? '').trim() || 'localhost',
            remotePort: String(entry?.remotePort ?? '').trim(),
        }))
        .filter((entry) => entry.name || entry.localPort || entry.remotePort)
        .map((entry) => ({ ...entry, localPort: Number(entry.localPort), remotePort: Number(entry.remotePort) }));
    if (forwards.some((entry) => !entry.name)) throw new Error('Give every port forward a name');
    if (!isValidForwardList(forwards)) throw new Error('Ports must be numbers from 1 to 65535 and the remote host a hostname or IP address (at most 20)');
    return forwards;
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 * @returns {{ forwards: Function, startForward: Function }} sidebar form handlers
 */
function registerPortForwards(vscode, context, app) {
    const forwardsOf = (alias) => app.store.readOrganizer().hosts[alias]?.forwards || [];
    const displayName = (alias) => app.store.readOrganizer().hosts[alias]?.label || alias;
    const describe = (entry) => 'localhost:' + entry.localPort + ' → ' + entry.remoteHost + ':' + entry.remotePort;

    async function start(alias, entry) {
        if (!app.sshConfig.hasAlias(alias) && app.store.readRemoteTargets()[alias]) {
            throw new Error('Import Missing SSH Hosts first, then configure your local SSH authentication.');
        }
        const { shellPath, shellArgs } = buildSshTerminalCommand({
            alias,
            forward: entry,
            sshPath: resolveSshExecutable(vscode),
            configFile: app.sshConfig.configFile(),
        });
        const terminal = vscode.window.createTerminal({
            name: 'Forward: ' + entry.name + ' (localhost:' + entry.localPort + ')',
            shellPath,
            shellArgs,
            cwd: vscode.Uri.file(os.homedir()),
            iconPath: new vscode.ThemeIcon('plug'),
        });
        terminal.show(true);
        await app.recordRecentHost(alias);
        const choice = await vscode.window.showInformationMessage(
            'Forwarding ' + describe(entry) + ' through ' + displayName(alias) + '. Close the terminal to stop.',
            'Open in Browser',
        );
        if (choice) await vscode.env.openExternal(vscode.Uri.parse('http://localhost:' + entry.localPort));
    }

    registerCommand(vscode, context, 'startForward', async (node) => {
        const aliases = node?.host ? [node.host] : app.allHosts();
        const items = aliases.flatMap((alias) => forwardsOf(alias).map((entry) => ({
            label: '$(plug) ' + entry.name,
            description: displayName(alias),
            detail: describe(entry),
            alias,
            entry,
        })));
        if (!items.length) {
            vscode.window.showInformationMessage(node?.host
                ? 'This host has no saved port forwards yet. Add them with Port Forwards.'
                : 'No saved port forwards yet. Right-click a host and choose Port Forwards to add some.');
            return;
        }
        const choice = await vscode.window.showQuickPick(items, { placeHolder: 'Start a port forward', matchOnDescription: true, matchOnDetail: true });
        if (choice) await start(choice.alias, choice.entry);
    });

    return {
        async forwards(node, value) {
            const forwards = requireForwardList(value);
            await app.updateOrganizer((organizer) => {
                const metadata = grouping.ensureHost(organizer, node.host);
                if (forwards.length) metadata.forwards = forwards;
                else delete metadata.forwards;
            });
        },

        /** Start the forward at index `value` from the sidebar menu. */
        async startForward(node, value) {
            const alias = await pickHost(vscode, app, node);
            const entry = forwardsOf(alias)[value];
            if (!Number.isInteger(value) || !entry) throw new Error('This port forward no longer exists');
            // Not awaited: the notification stays until dismissed, the form can close now.
            start(alias, entry).catch((error) => vscode.window.showErrorMessage('SSH Organizer: ' + error.message));
        },
    };
}

module.exports = { registerPortForwards, requireForwardList };
