'use strict';
// "Set up SSH key…": give a host a key file in one step.
//
// 1. Generate a new ed25519 key with ssh-keygen (optionally with a passphrase), or pick an
//    existing key in ~/.ssh.
// 2. Write it to the host as IdentityFile (the SSH configuration is backed up first).
// 3. Optionally open a terminal that adds the public key to the server's authorized_keys.
//    The server's password is typed there, into ssh itself; the extension never sees it.
//
// Private keys are never read, copied or synchronized; only the public key (.pub) is read.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expandHome } = require('../ssh/config-reader');
const { changeHostBlock, findStandaloneHostBlock } = require('../ssh/config-writer');
const { isValidIdentityFile, isValidHostname } = require('../ssh/hosts');
const { buildSshTerminalCommand, resolveSshExecutable, quoteForPosixShell } = require('../ssh/terminal');
const { runProcess, sshTool } = require('../utils/process');
const { registerCommand, pickHost, ensureLocalHost } = require('./command-helpers');

/** A public key line: type, base64 data and an optional comment without quotes. */
const PUBLIC_KEY_PATTERN = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/]+={0,3}(?: [^'\r\n\\]{0,200})?$/;

/** `~/.ssh/id_ed25519` for files in the home folder, otherwise the full path. */
function displayPath(file) {
    const home = os.homedir();
    return file.startsWith(home + path.sep) ? '~/' + file.slice(home.length + 1).split(path.sep).join('/') : file;
}

/** Private keys in ~/.ssh: files with a matching `.pub` next to them. */
function listKeyPairs(directory = path.join(os.homedir(), '.ssh')) {
    let names;
    try {
        names = fs.readdirSync(directory);
    } catch {
        return [];
    }
    return names
        .filter((name) => !name.endsWith('.pub') && names.includes(name + '.pub'))
        .map((name) => path.join(directory, name))
        .filter((file) => {
            try {
                return fs.statSync(file).isFile();
            } catch {
                return false;
            }
        })
        .sort();
}

/** The validated public key next to a private key file. */
function readPublicKey(privateKeyFile) {
    let text;
    try {
        text = fs.readFileSync(privateKeyFile + '.pub', 'utf8').trim();
    } catch {
        throw new Error('The public key ' + displayPath(privateKeyFile) + '.pub was not found');
    }
    if (!PUBLIC_KEY_PATTERN.test(text)) throw new Error('The public key ' + displayPath(privateKeyFile) + '.pub has an unexpected format');
    return text;
}

/**
 * The command that adds a public key to the server's authorized_keys, once. The key was
 * validated against PUBLIC_KEY_PATTERN, so quoting it is safe.
 */
function installKeyCommand(publicKey) {
    const key = quoteForPosixShell(publicKey);
    return 'umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && '
        + '{ grep -qxF ' + key + ' ~/.ssh/authorized_keys || printf \'%s\\n\' ' + key + ' >> ~/.ssh/authorized_keys; } && '
        + 'echo "The key is installed. From now on this host logs in with it."';
}

/** A file name for a new key that does not exist yet: id_ed25519_<alias>, -2, -3, ... */
function newKeyFile(alias, directory = path.join(os.homedir(), '.ssh')) {
    const base = 'id_ed25519_' + alias.replace(/[^a-zA-Z0-9_.-]/g, '_');
    for (let index = 1; index < 100; index++) {
        const file = path.join(directory, index === 1 ? base : base + '-' + index);
        if (!fs.existsSync(file) && !fs.existsSync(file + '.pub')) return file;
    }
    throw new Error('Choose a name for the new key');
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 * @param {{ pickIdentityFile: () => Promise<string | undefined> }} dependencies
 */
function registerKeyCommands(vscode, context, app, { pickIdentityFile }) {
    const { window } = vscode;

    /** Ask for an optional passphrase, twice when one is given. @returns {Promise<string | undefined>} */
    async function askPassphrase() {
        const first = await window.showInputBox({
            title: 'Passphrase for the new key',
            prompt: 'Optional. Protects the key file; leave empty for none. Not stored by SSH Organizer.',
            password: true,
            ignoreFocusOut: true,
        });
        if (first === undefined || first === '') return first;
        const second = await window.showInputBox({ title: 'Type the passphrase again', password: true, ignoreFocusOut: true });
        if (second === undefined) return undefined;
        if (second !== first) throw new Error('The passphrases do not match');
        return first;
    }

    async function generateKey(alias) {
        const suggested = newKeyFile(alias);
        const chosen = await window.showInputBox({
            title: 'New SSH key for ' + alias,
            prompt: 'Where to save the private key; the public key is saved next to it as .pub',
            value: displayPath(suggested),
            ignoreFocusOut: true,
            validateInput: (text) => {
                if (!isValidIdentityFile(text.trim())) return 'Enter a full path, for example ~/.ssh/id_ed25519_' + alias;
                return fs.existsSync(expandHome(text.trim())) ? 'This file already exists' : null;
            },
        });
        if (!chosen) return undefined;
        const passphrase = await askPassphrase();
        if (passphrase === undefined) return undefined;
        const file = expandHome(chosen.trim());
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        // The passphrase is an argument of ssh-keygen for a moment: it cannot read one from a
        // pipe. It is visible to other programs of this user while ssh-keygen runs.
        const keygen = sshTool(resolveSshExecutable(vscode), 'ssh-keygen');
        const result = await runProcess(keygen, ['-q', '-t', 'ed25519', '-f', file, '-N', passphrase, '-C', alias + ' (SSH Organizer)'], { timeoutMs: 30000 });
        if (result.code !== 0 || !fs.existsSync(file)) {
            throw new Error('ssh-keygen could not create the key: ' + (result.stderr.trim() || 'exit code ' + result.code));
        }
        return file;
    }

    /** Let the user pick a new or existing key. @returns {Promise<string | undefined>} the private key file */
    async function chooseKey(alias, current) {
        const items = [
            { label: '$(add) Generate a new key', description: 'ed25519, in ~/.ssh', action: 'generate' },
            ...listKeyPairs().map((file) => ({
                label: '$(key) ' + displayPath(file),
                description: displayPath(file) === current ? 'used by this host now' : '',
                file,
            })),
            { label: '$(folder-opened) Choose a key file…', action: 'browse' },
        ];
        const choice = await window.showQuickPick(items, { title: 'Set up an SSH key for ' + alias, placeHolder: 'Generate a new key, or use one you have' });
        if (!choice) return undefined;
        if (choice.action === 'generate') return generateKey(alias);
        if (choice.action === 'browse') {
            const picked = await pickIdentityFile();
            return picked ? expandHome(picked) : undefined;
        }
        return choice.file;
    }

    registerCommand(vscode, context, 'setUpKey', async (node) => {
        const alias = await pickHost(vscode, app, node);
        if (!alias) return;
        if (!await ensureLocalHost(vscode, app, alias)) return;
        app.sshConfig.reload();
        const configFile = app.sshConfig.configFile();
        // Refuse configurations that cannot be edited safely before asking anything.
        findStandaloneHostBlock(configFile, alias);

        const file = await chooseKey(alias, app.sshConfig.options[alias]?.identityFile);
        if (!file) return;
        const value = displayPath(file);
        if (!isValidIdentityFile(value)) throw new Error('This file path cannot be used in the SSH configuration');
        const publicKey = readPublicKey(file);

        app.sshConfig.reload();
        // A block without HostName connects to the alias itself; writing it keeps that.
        const target = app.sshConfig.targets[alias] || (isValidHostname(alias) ? { hostname: alias } : null);
        if (!target) throw new Error('Give the host a HostName first (Edit › SSH connection…)');
        changeHostBlock(configFile, alias, target, { identityFile: value });
        app.reloadSshConfig();
        app.sync.schedule();

        const answer = await window.showInformationMessage(
            alias + ' now uses ' + value + '. Copy the public key to the server? A terminal opens; type the server\'s password there once.',
            'Copy Key to Server', 'Not Now',
        );
        if (answer !== 'Copy Key to Server') return;
        const { shellPath, shellArgs } = buildSshTerminalCommand({
            alias,
            command: installKeyCommand(publicKey),
            stay: false,
            sshPath: resolveSshExecutable(vscode),
            configFile,
        });
        const terminal = window.createTerminal({
            name: 'SSH key: ' + alias,
            shellPath,
            shellArgs,
            cwd: vscode.Uri.file(os.homedir()),
            iconPath: new vscode.ThemeIcon('key'),
        });
        terminal.show();
    });
}

module.exports = { registerKeyCommands, listKeyPairs, readPublicKey, installKeyCommand, newKeyFile, displayPath, PUBLIC_KEY_PATTERN };
