'use strict';
// Building the `ssh` command for "Open in terminal".
//
// The terminal starts the OpenSSH client directly (no local shell), so the alias and
// options are passed as separate arguments and cannot be interpreted as shell syntax.
// Only a remote folder is sent as a command line, and it is quoted for the remote shell.
const os = require('os');
const path = require('path');
const { isValidHostAlias, isValidHostname } = require('./hosts');
const { expandHome } = require('./config-reader');
const { isValidRemoteFolder } = require('../organization/snapshot');

/** Quote a value for a POSIX shell: wrap in single quotes, escape embedded ones. */
function quoteForPosixShell(value) {
    return "'" + value.replace(/'/g, "'\\''") + "'";
}

/**
 * The OpenSSH client to start. Like the configuration file, `remote.SSH.path` is only
 * read from the user's settings, so an opened workspace cannot choose the program.
 * @param {typeof import('vscode')} vscode
 */
function resolveSshExecutable(vscode) {
    const configured = vscode.workspace.getConfiguration('remote.SSH').inspect('path')?.globalValue;
    return typeof configured === 'string' && configured.trim() ? expandHome(configured.trim()) : 'ssh';
}

/**
 * @param {object} options
 * @param {string} options.alias SSH alias to connect to
 * @param {string} [options.folder] remote folder to change into
 * @param {string} [options.command] command to run first; the remote shell stays open afterwards
 * @param {boolean} [options.stay] false: after the command, show its exit code and end the session
 * @param {{ localPort: number, remoteHost: string, remotePort: number }} [options.forward] only forward a port
 * @param {string} [options.sshPath] the OpenSSH client, `ssh` by default
 * @param {string} [options.configFile] SSH configuration; passed with -F unless it is the default
 * @returns {{ shellPath: string, shellArgs: string[] }}
 */
function buildSshTerminalCommand({ alias, folder, command, stay = true, forward, sshPath = 'ssh', configFile }) {
    if (!isValidHostAlias(alias)) throw new Error('Invalid SSH alias');
    const args = [];
    const defaultConfig = path.join(os.homedir(), '.ssh', 'config');
    if (configFile && path.resolve(configFile) !== path.resolve(defaultConfig)) args.push('-F', configFile);
    if (forward !== undefined) {
        const valid = [forward.localPort, forward.remotePort].every((port) => Number.isInteger(port) && port >= 1 && port <= 65535)
            && isValidHostname(forward.remoteHost);
        if (!valid) throw new Error('Invalid port forward');
        // Listen on the loopback address only, and fail loudly if the local port is taken.
        const remoteHost = forward.remoteHost.includes(':') ? '[' + forward.remoteHost + ']' : forward.remoteHost;
        args.push('-N', '-o', 'ExitOnForwardFailure=yes', '-L', `127.0.0.1:${forward.localPort}:${remoteHost}:${forward.remotePort}`, alias);
    } else if (command !== undefined) {
        if (typeof command !== 'string' || !command.trim() || /[\u0000-\u001f\u007f]/.test(command)) throw new Error('Invalid command');
        // The command is quoted and run with eval, so its own syntax (a "#" comment, a trailing
        // "&") cannot affect starting the interactive shell afterwards.
        const after = stay
            ? 'exec "$SHELL" -l'
            : 'status=$?; printf \'\\n[exit code %s] Press Enter to close.\' "$status"; read -r _';
        args.push('-t', alias, 'eval ' + quoteForPosixShell(command) + '; ' + after);
    } else if (folder !== undefined) {
        if (!isValidRemoteFolder(folder)) throw new Error('Invalid remote folder');
        // -t: the remote command gets an interactive terminal.
        args.push('-t', alias, 'cd ' + quoteForPosixShell(folder) + ' && exec "$SHELL" -l');
    } else {
        args.push(alias);
    }
    return { shellPath: sshPath, shellArgs: args };
}

module.exports = { buildSshTerminalCommand, resolveSshExecutable, quoteForPosixShell };
