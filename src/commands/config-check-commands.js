'use strict';
// "Check SSH Configuration": shows problems in the SSH configuration in VS Code's Problems
// panel and as squiggles in the file. After the first check, it re-runs whenever the
// configuration is reloaded.
const { checkSshConfig } = require('../ssh/config-check');
const { registerCommand } = require('./command-helpers');

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {import('../app').OrganizerApp} app
 */
function registerConfigCheck(vscode, context, app) {
    const diagnostics = vscode.languages.createDiagnosticCollection('SSH Organizer');
    context.subscriptions.push(diagnostics);
    let active = false;
    const severities = {
        error: vscode.DiagnosticSeverity.Error,
        warning: vscode.DiagnosticSeverity.Warning,
        information: vscode.DiagnosticSeverity.Information,
    };

    /** Run the check and publish the results. @returns {number} the number of problems */
    function publish() {
        const configFile = app.sshConfig.configFile();
        const issues = checkSshConfig(configFile);
        diagnostics.clear();
        diagnostics.set(vscode.Uri.file(configFile), issues.map((issue) => {
            const diagnostic = new vscode.Diagnostic(new vscode.Range(issue.line, 0, issue.line, 1000), issue.message, severities[issue.severity]);
            diagnostic.source = 'SSH Organizer';
            return diagnostic;
        }));
        return issues.length;
    }

    // Keep the results current once the user has asked for them.
    context.subscriptions.push(app.onDidChange(() => {
        if (active) publish();
    }));

    registerCommand(vscode, context, 'checkConfig', async () => {
        active = true;
        app.sshConfig.reload();
        const count = publish();
        if (!count) {
            vscode.window.showInformationMessage('No problems found in ' + app.sshConfig.configFile() + '.');
            return;
        }
        const choice = await vscode.window.showWarningMessage(
            count + (count === 1 ? ' problem' : ' problems') + ' found in ' + app.sshConfig.configFile() + '.',
            'Show Problems',
            'Open Configuration',
        );
        if (choice === 'Show Problems') await vscode.commands.executeCommand('workbench.actions.view.problems');
        if (choice === 'Open Configuration') await vscode.window.showTextDocument(vscode.Uri.file(app.sshConfig.configFile()));
    });
}

module.exports = { registerConfigCheck };
