'use strict';
// Synchronization, backups, import and export.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validateSnapshot } = require('../organization/snapshot');
const { addHostBlocks } = require('../ssh/config-writer');
const { readSmallTextFile } = require('../utils/files');
const { registerCommand, confirmModal } = require('./command-helpers');

const MAX_IMPORT_BYTES = 1024 * 1024;

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 * @param {import('../webviews/settings/settings-panel').SettingsPanel} settingsPanel
 */
function registerSyncCommands(vscode, context, app, settingsPanel) {
    const register = (name, handler) => registerCommand(vscode, context, name, handler);
    const { window } = vscode;

    register('configureSync', () => settingsPanel.open('sync'));
    register('backupHistory', () => settingsPanel.open('backups'));
    register('manageTags', () => settingsPanel.open('tags'));
    register('syncNow', () => app.sync.run(true, true));

    register('disableSync', async () => {
        app.sync.assertIdle();
        await app.syncEngine.disable();
        app.sync.setStatus('Cloud sync disabled');
    });

    register('restoreLocalBackup', async () => {
        app.sync.assertIdle();
        const backup = app.store.readLocalBackup();
        if (!backup) throw new Error('No local backup');
        if (!await confirmModal(vscode, 'Restore previous local snapshot?', 'Restore')) return;
        app.sync.assertIdle();
        await app.replaceLocal(backup);
        app.sync.schedule();
    });

    register('exportConfig', async () => {
        const uri = await window.showSaveDialog({
            defaultUri: vscode.Uri.file(path.join(os.homedir(), 'ssh-organizer.json')),
            filters: { JSON: ['json'] },
        });
        if (!uri) return;
        if (!await confirmModal(vscode, 'Export contains unencrypted SSH addresses, usernames and folder paths. Continue?', 'Export')) return;
        if (uri.scheme !== 'file') throw new Error('Choose a local file');
        // The save dialog already asked before replacing an existing file.
        fs.writeFileSync(uri.fsPath, JSON.stringify(app.localSnapshot(), null, 2), { mode: 0o600 });
        fs.chmodSync(uri.fsPath, 0o600);
        window.showInformationMessage('SSH configuration exported');
    });

    register('importConfig', async () => {
        app.sync.assertIdle();
        const files = await window.showOpenDialog({ canSelectMany: false, filters: { JSON: ['json'] } });
        if (!files?.length) return;
        if (files[0].scheme !== 'file') throw new Error('Choose a local file');
        let contents;
        try {
            contents = readSmallTextFile(files[0].fsPath, MAX_IMPORT_BYTES);
        } catch {
            throw new Error('Import exceeds 1 MB or is not a regular file');
        }
        let snapshot;
        try {
            snapshot = validateSnapshot(JSON.parse(contents));
        } catch (error) {
            throw new Error('Not a valid SSH Organizer export: ' + error.message);
        }
        if (!await confirmModal(vscode, 'Replace local organizer data with this file? Current data will be backed up. SSH config is not changed.', 'Import')) return;
        app.sync.assertIdle();
        await app.replaceLocal(snapshot);
        app.sync.schedule();
    });

    register('importTargets', async () => {
        const remoteTargets = validateSnapshot({ groups: [], hosts: {}, targets: app.store.readRemoteTargets() }).targets;
        const missing = Object.entries(remoteTargets).filter(([alias]) => !app.sshConfig.hasAlias(alias));
        if (!missing.length) {
            window.showInformationMessage('No missing SSH hosts');
            return;
        }
        const items = missing.map(([alias, target]) => ({
            label: alias,
            description: (target.user ? target.user + '@' : '') + target.hostname + ' (port ' + (target.port || 22) + ')',
            target,
        }));
        const selected = await window.showQuickPick(items, { canPickMany: true, placeHolder: 'Review server addresses and select hosts to import' });
        if (!selected?.length) return;
        const configFile = app.sshConfig.configFile();
        const question = 'Add ' + selected.length + ' basic SSH host blocks to ' + configFile + '? Existing contents will be backed up. '
            + 'Keys, jump hosts and other authentication options must be configured locally.';
        if (!await confirmModal(vscode, question, 'Import')) return;
        app.sshConfig.reload();
        addHostBlocks(configFile, Object.fromEntries(selected.map((item) => [item.label, item.target])), app.sshConfig.aliases);
        app.reloadSshConfig();
        app.sync.schedule();
    });
}

module.exports = { registerSyncCommands };
