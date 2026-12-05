'use strict';
// Importing hosts from PuTTY, MobaXterm or another SSH configuration file.
// Only hostname, user and port are imported, after the user picked the hosts and confirmed.
const crypto = require('crypto');
const fs = require('fs');
const { execFile } = require('child_process');
const grouping = require('../organization/grouping');
const { readConnectionTargets } = require('../ssh/config-reader');
const { addHostBlocks } = require('../ssh/config-writer');
const { decodeText, parsePuttySessions, parseMobaXtermSessions } = require('../import/parsers');
const { prepareImport } = require('../import/prepare-import');
const { MAX_TEXT_FILE_BYTES } = require('../utils/files');
const { registerCommand, confirmModal } = require('./command-helpers');

const PUTTY_REGISTRY_KEY = 'HKCU\\Software\\SimonTatham\\PuTTY\\Sessions';

/** Read a small text file chosen by the user, decoding UTF-16 exports. */
function readImportFile(file) {
    const stats = fs.statSync(file);
    if (!stats.isFile() || stats.size > MAX_TEXT_FILE_BYTES) throw new Error('Choose a file smaller than 2 MB');
    return decodeText(fs.readFileSync(file));
}

/** PuTTY sessions from the Windows registry of the current user. */
function readPuttyRegistry() {
    return new Promise((resolve, reject) => {
        execFile('reg', ['query', PUTTY_REGISTRY_KEY, '/s'], { timeout: 10000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
            if (error) reject(new Error('No PuTTY sessions found for this Windows user'));
            else resolve(stdout);
        });
    });
}

/** SSH configuration file: simple Host blocks with their HostName, User and Port. */
function sessionsFromSshConfig(file) {
    return Object.entries(readConnectionTargets(file)).map(([alias, target]) => ({ name: alias, ...target, groupPath: [] }));
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 */
function registerImportCommands(vscode, context, app) {
    const { window } = vscode;

    async function chooseFile(title, filters) {
        const chosen = await window.showOpenDialog({ title, canSelectMany: false, openLabel: 'Import', filters });
        return chosen?.[0]?.fsPath;
    }

    const sources = [
        ...(process.platform === 'win32' ? [{
            label: '$(window) PuTTY',
            description: 'Sessions saved in PuTTY on this computer',
            read: async () => parsePuttySessions(await readPuttyRegistry()),
        }] : []),
        {
            label: '$(file) PuTTY export (.reg)',
            description: 'A file exported from the PuTTY registry key with regedit',
            read: async () => {
                const file = await chooseFile('Choose a PuTTY .reg export', { 'Registry export': ['reg'], 'All files': ['*'] });
                return file && parsePuttySessions(readImportFile(file));
            },
        },
        {
            label: '$(file) MobaXterm sessions',
            description: '.mxtsessions export or MobaXterm.ini; folders become groups',
            read: async () => {
                const file = await chooseFile('Choose MobaXterm sessions', { 'MobaXterm sessions': ['mxtsessions', 'ini'], 'All files': ['*'] });
                return file && parseMobaXtermSessions(readImportFile(file));
            },
        },
        {
            label: '$(file) SSH config file',
            description: 'Another OpenSSH config, for example exported from Termius',
            read: async () => {
                const file = await chooseFile('Choose an SSH config file', undefined);
                return file && sessionsFromSshConfig(file);
            },
        },
    ];

    registerCommand(vscode, context, 'importHosts', async () => {
        const source = await window.showQuickPick(sources, { placeHolder: 'Import hosts from…' });
        if (!source) return;
        const sessions = await source.read();
        if (!sessions) return;

        app.sshConfig.reload();
        const catalog = app.catalog();
        const { hosts, invalid, existing } = prepareImport(sessions, app.allHosts(), { ...catalog.remoteTargets, ...catalog.localTargets });
        const skipped = [existing && existing + ' already present', invalid && invalid + ' invalid'].filter(Boolean).join(', ');
        if (!hosts.length) {
            window.showInformationMessage('No new SSH hosts to import' + (skipped ? ' (' + skipped + ').' : '.'));
            return;
        }

        const picked = await window.showQuickPick(hosts.map((host) => ({
            label: host.alias,
            description: (host.target.user ? host.target.user + '@' : '') + host.target.hostname + (host.target.port ? ':' + host.target.port : ''),
            detail: host.groupPath.length ? host.groupPath.join(' / ') : undefined,
            picked: true,
            host,
        })), { canPickMany: true, placeHolder: 'Choose the hosts to add' + (skipped ? ' (skipped: ' + skipped + ')' : '') });
        if (!picked?.length) return;

        const chosen = picked.map((item) => item.host);
        const confirmed = await confirmModal(vscode, 'Add ' + chosen.length + ' SSH hosts to ' + app.sshConfig.configFile()
            + '? A backup of the file is made first; existing hosts are not changed.', 'Import');
        if (!confirmed) return;
        app.sync.assertIdle('Sync is running; retry after it finishes');

        app.sshConfig.reload();
        const targets = Object.fromEntries(chosen.map((host) => [host.alias, host.target]));
        const added = addHostBlocks(app.sshConfig.configFile(), targets, app.sshConfig.aliases);
        const now = Date.now();
        await app.updateOrganizer((organizer) => {
            chosen.forEach((host, index) => {
                const metadata = grouping.ensureHost(organizer, host.alias);
                // Keep the imported order when sorting by creation date.
                metadata.added = now + index;
                if (host.groupPath.length) metadata.group = grouping.ensureGroupPath(organizer, host.groupPath, crypto.randomUUID);
            });
        });
        app.reloadSshConfig();
        window.showInformationMessage('Imported ' + added + ' SSH hosts.');
    });
}

module.exports = { registerImportCommands, readImportFile };
