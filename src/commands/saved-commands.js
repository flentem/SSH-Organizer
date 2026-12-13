'use strict';
// Saved commands per host ("Tail nginx log", "Restart PHP-FPM"), run in a terminal on this
// computer through `ssh -t`. They are part of the synchronized, encrypted organizer data.
// A command only runs when the user picks it.
//
// A command may ask questions when it runs: `{{service}}` or `{{lines:100}}` (with a default).
// The last answers are offered again next time, on this computer only. Answers to questions
// whose name suggests a secret (password, token, ...) are typed hidden and never remembered.
const os = require('os');
const grouping = require('../organization/grouping');
const { isValidCommandList, COMMAND_ENDINGS } = require('../organization/snapshot');
const { buildSshTerminalCommand, resolveSshExecutable, quoteForPosixShell } = require('../ssh/terminal');
const { registerCommand, pickHost, ensureLocalHost, confirmModal } = require('./command-helpers');

/** Running a command on more hosts than this at once asks first. */
const RUN_WITHOUT_ASKING = 5;

/** `{{name}}` or `{{name:default}}`; a default runs up to the closing braces. */
const QUESTION_PATTERN = /\{\{([a-zA-Z_][a-zA-Z0-9_]{0,39})(?::([^{}]*))?\}\}/g;

/** Clean up the list posted by the form; empty rows are dropped. */
function requireCommandList(value) {
    if (!Array.isArray(value)) throw new Error('Invalid command list');
    const commands = value
        .map((entry) => ({
            name: String(entry?.name ?? '').trim(),
            command: String(entry?.command ?? '').trim(),
            ...(entry?.root === true ? { root: true } : {}),
            ...(COMMAND_ENDINGS.includes(entry?.after) && entry.after !== 'stay' ? { after: entry.after } : {}),
        }))
        .filter((entry) => entry.name || entry.command);
    if (commands.some((entry) => !entry.name || !entry.command)) throw new Error('Give every command a name and a command line');
    if (!isValidCommandList(commands)) throw new Error('Commands must be single lines (names up to 80, commands up to 1000 characters; at most 30)');
    return commands;
}

/**
 * The questions of a command, in order of appearance, each once.
 * @returns {{ name: string, defaultValue?: string, secret: boolean }[]}
 */
function commandQuestions(command) {
    const questions = new Map();
    for (const [, name, defaultValue] of command.matchAll(QUESTION_PATTERN)) {
        if (!questions.has(name)) questions.set(name, { name, defaultValue, secret: isSecretName(name) });
    }
    return [...questions.values()];
}

/** Names that hold a password, secret or token, or end with "key" (api_key, not pubkey). */
function isSecretName(name) {
    const lower = name.toLowerCase();
    return /(password|passwd|secret|token)/.test(lower) || (/key$/.test(lower) && !/pubkey$/.test(lower));
}

/** Put the answers into the command text. */
function fillQuestions(command, answers) {
    return command.replace(QUESTION_PATTERN, (match, name) => (Object.hasOwn(answers, name) ? answers[name] : match));
}

/**
 * The command line that runs on the server: with the answers filled in, and through sudo
 * when the command needs root. sudo asks for its password in the terminal, as always.
 */
function buildRemoteCommand(entry, answers = {}) {
    const filled = fillQuestions(entry.command, answers);
    if (/[\u0000-\u001f\u007f]/.test(filled)) throw new Error('Answers must be single lines');
    return entry.root ? 'sudo sh -c ' + quoteForPosixShell(filled) : filled;
}

/** Key under which the answers of one command on one host are remembered. */
const answerKey = (alias, entry) => alias + '\u0000' + entry.name;

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 * @returns {{ commands: Function, runCommand: Function }} sidebar form handlers
 */
function registerSavedCommands(vscode, context, app) {
    const commandsOf = (alias) => app.store.readOrganizer().hosts[alias]?.commands || [];
    const displayName = (alias) => app.store.readOrganizer().hosts[alias]?.label || alias;

    /**
     * Ask the command's questions. The last answers on `aliases[0]` are offered first.
     * @returns {Promise<Record<string, string> | undefined>} undefined when cancelled
     */
    async function askQuestions(aliases, entry) {
        const questions = commandQuestions(entry.command);
        if (!questions.length) return {};
        const remembered = app.store.readCommandAnswers(answerKey(aliases[0], entry));
        const answers = {};
        for (const question of questions) {
            const offered = question.secret ? '' : (remembered[question.name] ?? question.defaultValue ?? '');
            const answer = await vscode.window.showInputBox({
                title: entry.name + (aliases.length === 1 ? ' on ' + displayName(aliases[0]) : ' on ' + aliases.length + ' hosts'),
                prompt: question.name + (question.secret ? ' (hidden, not remembered)' : '')
                    + (!question.secret && question.defaultValue ? ' — empty uses the default: ' + question.defaultValue : ''),
                value: offered,
                password: question.secret,
                ignoreFocusOut: true,
                validateInput: (text) => (/[\u0000-\u001f\u007f]/.test(text) ? 'One line only' : null),
            });
            if (answer === undefined) return undefined;
            answers[question.name] = answer === '' && question.defaultValue !== undefined && !question.secret ? question.defaultValue : answer;
        }
        const keep = Object.fromEntries(questions.filter((question) => !question.secret).map((question) => [question.name, answers[question.name]]));
        if (Object.keys(keep).length) {
            for (const alias of aliases) await app.store.writeCommandAnswers(answerKey(alias, entry), keep);
        }
        return answers;
    }

    function openTerminal(alias, entry, remoteCommand) {
        const { shellPath, shellArgs } = buildSshTerminalCommand({
            alias,
            command: remoteCommand,
            stay: entry.after !== 'close',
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
    }

    async function run(alias, entry) {
        if (!await ensureLocalHost(vscode, app, alias)) return;
        const answers = await askQuestions([alias], entry);
        if (!answers) return;
        openTerminal(alias, entry, buildRemoteCommand(entry, answers));
        await app.recordRecentHost(alias);
    }

    // From the Command Palette (no row): every saved command of every host.
    // From VS Code's menu on a host: that host's commands.
    registerCommand(vscode, context, 'runCommand', async (node) => {
        const aliases = node?.host ? [node.host] : app.allHosts();
        const items = aliases.flatMap((alias) => commandsOf(alias).map((entry) => ({
            label: '$(play) ' + entry.name,
            description: displayName(alias) + (entry.root ? ' · sudo' : ''),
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

    /**
     * Run one saved command on several hosts, each in a terminal of its own. The command is
     * chosen by name among the commands of the selected hosts; it runs on each host that has
     * a command with that name, in that host's own version.
     */
    registerCommand(vscode, context, 'runCommandOnHosts', async (requested) => {
        const aliases = (Array.isArray(requested) ? requested : []).filter((alias) => app.hasHost(alias));
        const byName = new Map();
        for (const alias of aliases) {
            for (const entry of commandsOf(alias)) {
                if (!byName.has(entry.name)) byName.set(entry.name, []);
                byName.get(entry.name).push(alias);
            }
        }
        if (!byName.size) {
            vscode.window.showInformationMessage('None of the selected hosts has saved commands yet.');
            return;
        }
        const choice = await vscode.window.showQuickPick([...byName].map(([name, hosts]) => ({
            label: '$(play) ' + name,
            description: 'on ' + hosts.length + ' of ' + aliases.length + ' hosts',
            name,
            hosts,
        })), { placeHolder: 'Run a saved command on the selected hosts' });
        if (!choice) return;
        if (choice.hosts.length > RUN_WITHOUT_ASKING
            && !await confirmModal(vscode, 'Run "' + choice.name + '" on ' + choice.hosts.length + ' hosts, each in its own terminal?', 'Run on ' + choice.hosts.length)) return;
        const entries = choice.hosts.map((alias) => [alias, commandsOf(alias).find((entry) => entry.name === choice.name)]);
        // The questions are asked once; every host gets the same answers.
        const answers = await askQuestions(choice.hosts, entries[0][1]);
        if (!answers) return;
        for (const [alias, entry] of entries) {
            if (!await ensureLocalHost(vscode, app, alias)) continue;
            openTerminal(alias, entry, buildRemoteCommand(entry, answers));
        }
        await app.recordRecentHost(choice.hosts[0]);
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

module.exports = { registerSavedCommands, requireCommandList, commandQuestions, fillQuestions, buildRemoteCommand, isSecretName };
