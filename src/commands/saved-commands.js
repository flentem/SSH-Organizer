'use strict';
// Saved commands per host ("Tail nginx log", "Restart PHP-FPM"), run in a terminal on this
// computer through `ssh -t`. They are part of the synchronized, encrypted organizer data.
// A command only runs when the user picks it.
const os = require('os');
const grouping = require('../organization/grouping');
const { isValidCommandList } = require('../organization/snapshot');
const { buildSshTerminalCommand, resolveSshExecutable } = require('../ssh/terminal');
const { registerCommand, pickHost } = require('./command-helpers');

/** Clean up the list posted by the form; empty rows are dropped. */
function requireCommandList(value) {
    if (!Array.isArray(value)) throw new Error('Invalid command list');
    const commands = value
        .map((entry) => ({ name: String(entry?.name ?? '').trim(), command: String(entry?.command ?? '').trim() }))
        .filter((entry) => entry.name || entry.command);
    if (commands.some((entry) => !entry.name || !entry.command)) throw new Error('Give every command a name and a command line');
    if (!isValidCommandList(commands)) throw new Error('Commands must be single lines (names up to 80, commands up to 1000 characters; at most 30)');
    return commands;
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 * @returns {{ commands: Function, runCommand: Function }} sidebar form handlers
 */
function registerSavedCommands(vscode, context, app) {
    const commandsOf = (alias) => app.store.readOrganizer().hosts[alias]?.commands || [];
    const displayName = (alias) => app.store.readOrganizer().hosts[alias]?.label || alias;

    async function run(alias, entry) {
        if (!app.sshConfig.hasAlias(alias) && app.store.readRemoteTargets()[alias]) {
            throw new Error('Import Missing SSH Hosts first, then configure your local SSH authentication.');
        }
        const { shellPath, shellArgs } = buildSshTerminalCommand({
            alias,
            command: entry.command,
            sshPath: resolveSshExecutable(vscode),
            configFile: app.sshConfig.configFile(),
        });
        const terminal = vscode.window.createTerminal({
            name: displayName(alias) + ': ' + entry.name,
            shellPath,
            shellArgs,
            cwd: vscode.Uri.file(os.homedir()),
            iconPath: new vscode.ThemeIcon('play'),
        });
        terminal.show();
        await app.recordRecentHost(alias);
    }

    // From the Command Palette (no row): every saved command of every host.
    // From VS Code's menu on a host: that host's commands.
    registerCommand(vscode, context, 'runCommand', async (node) => {
        const aliases = node?.host ? [node.host] : app.allHosts();
        const items = aliases.flatMap((alias) => commandsOf(alias).map((entry) => ({
            label: '$(play) ' + entry.name,
            description: displayName(alias),
            detail: entry.command,
            alias,
            entry,
        })));
        if (!items.length) {
            vscode.window.showInformationMessage(node?.host
                ? 'This host has no saved commands yet. Add them with Saved Commands.'
                : 'No saved commands yet. Right-click a host and choose Saved Commands to add some.');
            return;
        }
        const choice = await vscode.window.showQuickPick(items, { placeHolder: 'Run a saved command', matchOnDescription: true, matchOnDetail: true });
        if (choice) await run(choice.alias, choice.entry);
    });

    return {
        /** Save the host's list of commands. */
        async commands(node, value) {
            const commands = requireCommandList(value);
            await app.updateOrganizer((organizer) => {
                const metadata = grouping.ensureHost(organizer, node.host);
                if (commands.length) metadata.commands = commands;
                else delete metadata.commands;
            });
        },

        /** Run the command at index `value` from the sidebar menu. */
        async runCommand(node, value) {
            const alias = await pickHost(vscode, app, node);
            const entry = commandsOf(alias)[value];
            if (!Number.isInteger(value) || !entry) throw new Error('This command no longer exists');
            await run(alias, entry);
        },
    };
}

module.exports = { registerSavedCommands, requireCommandList };
