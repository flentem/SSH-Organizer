'use strict';
// Consistency checks between package.json and the code.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const manifest = require('../package.json');
const { activateExtension } = require('./helpers/fake-vscode');

const contributed = new Set(manifest.contributes.commands.map((command) => command.command));

test('every menu entry refers to a contributed command', () => {
    for (const entries of Object.values(manifest.contributes.menus)) {
        for (const entry of entries) {
            if (entry.command) assert.ok(contributed.has(entry.command), entry.command);
        }
    }
});

test('Webview context menus use the documented webviewId context key', () => {
    for (const entry of manifest.contributes.menus['webview/context']) {
        assert.match(entry.when, /webviewId == sshOrganizer/);
        assert.doesNotMatch(entry.when, /\bwebview ==/);
    }
});

test('every contributed command is registered, and row-only commands are hidden from the palette', () => {
    const client = activateExtension();
    try {
        const registered = new Set(client.commands.keys());
        for (const command of contributed) assert.ok(registered.has(command), command + ' is not registered');
    } finally {
        client.dispose();
    }
    const hidden = new Set(manifest.contributes.menus.commandPalette.filter((entry) => entry.when === 'false').map((entry) => entry.command));
    for (const rowOnly of ['color', 'deleteGroup', 'removeFolder', 'forgetHost']) {
        assert.ok(hidden.has('sshOrganizer.' + rowOnly), rowOnly + ' needs a row and should be hidden from the Command Palette');
    }
});

test('the package points at existing files', () => {
    const root = path.resolve(__dirname, '..');
    assert.ok(fs.existsSync(path.join(root, manifest.main)));
    assert.ok(fs.existsSync(path.join(root, manifest.icon)));
    assert.ok(fs.existsSync(path.join(root, manifest.contributes.viewsContainers.activitybar[0].icon)));
});

test('the walkthrough links to real commands and packaged media', () => {
    const root = path.resolve(__dirname, '..');
    const [walkthrough] = manifest.contributes.walkthroughs;
    assert.equal(walkthrough.id, 'gettingStarted');
    const builtIn = new Set(['sshOrganizer.focus']); // created by VS Code for the view
    const ignored = fs.readFileSync(path.join(root, '.vscodeignore'), 'utf8').split('\n').map((line) => line.trim());
    for (const step of walkthrough.steps) {
        for (const [, command] of step.description.matchAll(/\(command:([\w.]+)\)/g)) {
            assert.ok(contributed.has(command) || builtIn.has(command), step.id + ': ' + command);
        }
        for (const event of step.completionEvents) {
            const command = event.match(/^onCommand:(.+)$/)?.[1];
            if (command) assert.ok(contributed.has(command), step.id + ': ' + command);
        }
        const media = step.media.markdown || step.media.image;
        assert.ok(fs.existsSync(path.join(root, media)), media);
        assert.ok(!ignored.includes(media), media + ' must be packaged');
    }
});

test('native menu entries only appear on rows that support their action', () => {
    const { ROW_ACTIONS } = require('../src/webviews/sidebar/row-actions');
    const submenuActions = { 'sshOrganizer.native.colors': 'color', 'sshOrganizer.native.copy': 'copyHostname', 'sshOrganizer.native.warnings': 'warning' };
    for (const entry of manifest.contributes.menus['webview/context']) {
        const action = entry.submenu ? submenuActions[entry.submenu] : entry.command.replace('sshOrganizer.native.', '');
        assert.ok(action, JSON.stringify(entry));
        const kinds = [...entry.when.matchAll(/sshOrganizerKind == (\w+)/g)].map((match) => match[1]);
        assert.ok(kinds.length, (entry.command || entry.submenu) + ' must name the row kinds it applies to');
        for (const kind of kinds) {
            assert.ok((ROW_ACTIONS[kind] || []).includes(action), (entry.command || entry.submenu) + ' is not an action of ' + kind + ' rows');
        }
    }
});
