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
