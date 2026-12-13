'use strict';
// Tracks the local OpenSSH configuration used by Microsoft Remote - SSH.
const os = require('os');
const path = require('path');
const { readHostAliases, readConnectionTargets, readHostOptions, readDisabledHosts, expandHome } = require('./config-reader');

/**
 * Resolve the SSH configuration file the same way Remote - SSH does.
 *
 * Only the user-level value of `remote.SSH.configFile` is honoured. A workspace (for
 * example a cloned repository or a remote server's `.vscode/settings.json`) must not be
 * able to redirect where this extension writes Host blocks and backups.
 *
 * @param {typeof import('vscode')} vscode
 */
function resolveSshConfigFile(vscode) {
    const configured = vscode.workspace.getConfiguration('remote.SSH').inspect('configFile')?.globalValue;
    const file = typeof configured === 'string' && configured.trim() ? configured.trim() : path.join(os.homedir(), '.ssh', 'config');
    return expandHome(file).replace(/\$\{userHome\}/g, os.homedir());
}

class SshConfigService {
    /** @param {typeof import('vscode')} vscode */
    constructor(vscode) {
        this.vscode = vscode;
        /** Aliases defined in the SSH configuration, including Include files. */
        this.aliases = [];
        /** Problems found while reading the configuration. */
        this.warnings = [];
        /** HostName/User/Port of simple Host blocks in the main configuration file. */
        this.targets = {};
        /** IdentityFile/ProxyJump of simple Host blocks in the main file; local only, never synchronized. */
        this.options = {};
        /** Hosts disabled with SSH Organizer (commented out), with their HostName/User/Port. */
        this.disabled = {};
    }

    configFile() {
        return resolveSshConfigFile(this.vscode);
    }

    /** Re-read the configuration from disk. */
    reload() {
        const file = this.configFile();
        ({ hosts: this.aliases, warnings: this.warnings } = readHostAliases(file));
        try {
            this.targets = readConnectionTargets(file);
            this.options = readHostOptions(file);
            this.disabled = readDisabledHosts(file);
        } catch {
            this.targets = {};
            this.options = {};
            this.disabled = {};
        }
    }

    /** Read the connection targets straight from disk (used for snapshots). */
    readTargets() {
        return readConnectionTargets(this.configFile());
    }

    hasAlias(alias) {
        return this.aliases.includes(alias);
    }

    /** True when the host is disabled (commented out) and not also defined normally. */
    isDisabled(alias) {
        return Object.hasOwn(this.disabled, alias) && !this.hasAlias(alias);
    }

    /** Connection details of disabled hosts that have a HostName. */
    disabledTargets() {
        return Object.fromEntries(Object.entries(this.disabled).filter(([alias, target]) => target.hostname && !this.hasAlias(alias)));
    }
}

module.exports = { SshConfigService, resolveSshConfigFile };
