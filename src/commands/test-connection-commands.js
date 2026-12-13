'use strict';
// "Test connection…" for a host: a panel with the checklist of src/ssh/connection-test.js
// and buttons that fix what failed. After a fix the test runs again.
const dns = require('dns');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { runConnectionTest, formatReport, FIX_LABELS } = require('../ssh/connection-test');
const { changeHostBlock } = require('../ssh/config-writer');
const { resolveSshExecutable } = require('../ssh/terminal');
const { probe } = require('../reachability');
const { runProcess, sshTool } = require('../utils/process');
const { renderWebviewHtml, webviewOptions } = require('../webviews/shared/webview-html');
const { registerCommand, executeCommand, pickHost, confirmModal, ensureLocalHost } = require('./command-helpers');

const PANEL_TYPE = 'sshOrganizerTestConnection';

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 * @param {{ openHostForm: (action: string, alias: string) => void }} sidebar
 */
function registerTestConnection(vscode, context, app, sidebar) {
    /** One panel per host. */
    const panels = new Map();

    function tools() {
        const ssh = resolveSshExecutable(vscode);
        return { ssh, sshKeygen: sshTool(ssh, 'ssh-keygen'), sshAdd: sshTool(ssh, 'ssh-add') };
    }

    function createPanel(alias) {
        const panel = vscode.window.createWebviewPanel(PANEL_TYPE, 'Test connection: ' + alias, vscode.ViewColumn.One, {
            ...webviewOptions(vscode),
            retainContextWhenHidden: true,
        });
        panel.webview.html = renderWebviewHtml(panel.webview, vscode, 'test-connection/test-connection.html');
        const entry = { panel, alias, steps: [], running: false, ready: false, rerun: false };
        panels.set(alias, entry);
        panel.onDidDispose(() => panels.delete(alias));
        panel.webview.onDidReceiveMessage((message) => handleMessage(entry, message).catch((error) => {
            vscode.window.showErrorMessage('SSH Organizer: ' + error.message);
            post(entry);
        }));
        return entry;
    }

    function post(entry, extra = {}) {
        if (!entry.ready) return;
        entry.panel.webview.postMessage({
            type: 'state',
            alias: entry.alias,
            label: app.store.readOrganizer().hosts[entry.alias]?.label || entry.alias,
            steps: entry.steps,
            running: entry.running,
            fixLabels: FIX_LABELS,
            ...extra,
        });
    }

    async function runTest(entry) {
        if (entry.running) {
            entry.rerun = true;
            return;
        }
        entry.running = true;
        entry.steps = [];
        post(entry);
        app.sshConfig.reload();
        const configFile = app.sshConfig.configFile();
        const defaultConfig = path.join(os.homedir(), '.ssh', 'config');
        try {
            await runConnectionTest({
                alias: entry.alias,
                configFile: path.resolve(configFile) === path.resolve(defaultConfig) ? undefined : configFile,
                ...tools(),
                configuredIdentityFile: app.sshConfig.options[entry.alias]?.identityFile,
                run: runProcess,
                lookup: (host) => dns.promises.lookup(host).then((result) => result.address),
                probe: (host, port) => probeWithError(host, port),
                onStep: (steps) => {
                    entry.steps = steps;
                    post(entry);
                },
            });
        } finally {
            entry.running = false;
            post(entry);
        }
        if (entry.rerun) {
            entry.rerun = false;
            await runTest(entry);
        }
    }

    /** A TCP probe that also reports why it failed (refused or no answer). */
    function probeWithError(host, port) {
        return new Promise((resolve) => {
            const started = Date.now();
            let error;
            const connect = (options) => {
                const socket = net.connect(options);
                socket.once('error', (cause) => { error = cause.code; });
                return socket;
            };
            probe(connect, host, port, 5000).then((status) => resolve({ status, ms: Date.now() - started, error }));
        });
    }

    async function applyFix(entry, fix, step) {
        const { alias } = entry;
        const file = typeof step?.file === 'string' ? step.file : undefined;
        switch (fix) {
            case 'editHost':
                await executeCommand(vscode, 'focus');
                sidebar.openHostForm('editHost', alias);
                return false;
            case 'setUpKey':
                await executeCommand(vscode, 'setUpKey', { type: 'host', host: alias });
                return true;
            case 'connectTerminal':
                await executeCommand(vscode, 'openTerminal', { type: 'host', host: alias });
                return false;
            case 'makePrivate':
                if (!file) return false;
                fs.chmodSync(file, 0o600);
                return true;
            case 'addToAgent': {
                if (!file) return false;
                const terminal = vscode.window.createTerminal({
                    name: 'ssh-add',
                    shellPath: tools().sshAdd,
                    shellArgs: [file],
                    cwd: vscode.Uri.file(os.homedir()),
                    iconPath: new vscode.ThemeIcon('key'),
                });
                terminal.show();
                vscode.window.showInformationMessage('Type the key\'s passphrase in the terminal, then press Run Again.');
                return false;
            }
            case 'identitiesOnly': {
                app.sshConfig.reload();
                const target = app.sshConfig.targets[alias];
                if (!target) throw new Error('Give the host a HostName first (Edit Host)');
                changeHostBlock(app.sshConfig.configFile(), alias, target, { identitiesOnly: true });
                app.reloadSshConfig();
                return true;
            }
            case 'forgetHostKey': {
                const name = entry.steps.find((candidate) => candidate.id === 'hostKey')?.knownName;
                if (!name) return false;
                const confirmed = await confirmModal(vscode,
                    'Forget the stored identity of ' + name + '? Only do this when you know why it changed, for example after reinstalling the server. '
                    + 'If you are not sure, ask whoever runs the server: a changed identity can also mean the connection is intercepted.',
                    'Forget Old Key');
                if (!confirmed) return false;
                const result = await runProcess(tools().sshKeygen, ['-R', name], { timeoutMs: 10000 });
                if (result.code !== 0) throw new Error('ssh-keygen -R failed: ' + (result.stderr.trim() || result.code));
                vscode.window.showInformationMessage('Forgotten. The next connection asks you to confirm the server\'s new fingerprint.');
                await executeCommand(vscode, 'openTerminal', { type: 'host', host: alias });
                return false;
            }
            default:
                return false;
        }
    }

    async function handleMessage(entry, message) {
        if (!message || typeof message !== 'object') return;
        if (message.type === 'ready') {
            entry.ready = true;
            post(entry);
            if (!entry.steps.length && !entry.running) await runTest(entry);
        } else if (message.type === 'rerun') {
            await runTest(entry);
        } else if (message.type === 'copy') {
            await vscode.env.clipboard.writeText(formatReport(entry.alias, entry.steps));
            vscode.window.setStatusBarMessage('$(check) Copied the connection report', 3000);
        } else if (message.type === 'fix' && typeof message.fix === 'string' && Object.hasOwn(FIX_LABELS, message.fix)) {
            // Only fixes the step actually offered are accepted.
            const step = entry.steps.find((candidate) => candidate.id === message.step);
            if (!step?.fixes?.includes(message.fix)) return;
            const rerun = await applyFix(entry, message.fix, step);
            if (rerun) await runTest(entry);
        }
    }

    registerCommand(vscode, context, 'testConnection', async (node) => {
        const alias = await pickHost(vscode, app, node);
        if (!alias || !app.hasHost(alias)) return;
        // Hosts that only arrived through sync, or are disabled, are added or enabled after one question.
        if (!await ensureLocalHost(vscode, app, alias)) return;
        if (!app.sshConfig.hasAlias(alias)) throw new Error(alias + ' has no connection details to test. Edit it to add a hostname.');
        const existing = panels.get(alias);
        if (existing) {
            existing.panel.reveal();
            await runTest(existing);
            return;
        }
        createPanel(alias);
    });

    context.subscriptions.push({ dispose: () => { for (const entry of panels.values()) entry.panel.dispose(); } });
}

module.exports = { registerTestConnection, PANEL_TYPE };
