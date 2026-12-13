'use strict';
// The Home, Test connection and What's New pages, and the Shortcuts settings page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skipReason, launchBrowser, emit, applyTheme } = require('./harness');
const { openPage, openSettings } = require('./pages');
const { SHORTCUTS } = require('../../src/webviews/sidebar/row-actions');

const theme = {
    'editor-background': '#1f1f1f',
    foreground: '#cccccc',
    descriptionForeground: '#9d9d9d',
    'editorWidget-background': '#252526',
    'panel-border': '#3c3c3c',
    'button-background': '#0078d4',
    'button-foreground': '#ffffff',
    focusBorder: '#0078d4',
    'charts-red': '#f14c4c',
    'charts-green': '#89d185',
};

async function withPage(template, viewport, run) {
    const browser = await launchBrowser();
    try {
        const page = await browser.newPage({ viewport });
        const errors = [];
        page.on('pageerror', (error) => errors.push(String(error)));
        page.setDefaultTimeout(3000);
        await openPage(page, template);
        await applyTheme(page, theme);
        await run(page);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
}

const messages = (page) => page.evaluate(() => window.messages);
const clear = (page) => page.evaluate(() => { window.messages.length = 0; });

const card = (alias, extra = {}) => ({ alias, label: alias, target: { hostname: alias + '.example.com', user: 'deploy' }, tags: [], ...extra });

test('Home: counters, sections, search, keys and card buttons', { skip: skipReason }, async () => {
    await withPage('home/home.html', { width: 1100, height: 900 }, async (page) => {
        assert.deepEqual(await messages(page), [{ type: 'ready' }]);
        const state = {
            favorites: [card('web', { favorite: true, reachable: 'up', provider: 'Hetzner', tags: ['prod'] })],
            recent: [card('db', { lastConnected: Date.now() - 5 * 60000, reachable: 'down', hasCommands: true })],
            groups: [{ id: 'g', name: 'Shop', hostCount: 2, downCount: 1, hosts: [card('web', { favorite: true, reachable: 'up' })],
                groups: [{ id: 's', name: 'Databases', hostCount: 1, downCount: 1, hosts: [card('db', { reachable: 'down' })], groups: [] }] }],
            ungrouped: [card('laptop')],
            counts: { hosts: 3, groups: 2, up: 1, down: 1 },
            checkEnabled: true,
            defaultWindow: 'current',
            openOnStartup: true,
            tags: [{ name: 'prod', color: '#f87171' }],
        };
        await emit(page, { type: 'state', state });
        assert.deepEqual(await page.locator('#counters > *').allInnerTexts(), ['3 hosts in 2 groups', '1 up', '1 down']);
        assert.deepEqual(await page.locator('.section-head button.fold').allInnerTexts(), ['Favorites', 'Recent', 'Shop', 'Other hosts']);
        assert.equal(await page.locator('.subsection-title').innerText(), 'DATABASES1');
        assert.equal(await page.locator('.subsection-title .count').innerText(), '1');
        assert.match(await page.locator('.cards').nth(1).innerText(), /5 minutes ago/);
        assert.equal(await page.locator('#search').evaluate((input) => input === document.activeElement), true, 'the search box has the focus');

        // A click selects a card, a double-click connects; its buttons do the rest.
        await clear(page);
        await page.locator('.card', { hasText: 'laptop' }).locator('.name').click();
        assert.deepEqual(await messages(page), [], 'a single click does not connect');
        assert.equal(await page.evaluate(() => document.activeElement.dataset.alias), 'laptop');
        await page.locator('.card', { hasText: 'laptop' }).locator('.name').dblclick();
        await page.locator('.card', { hasText: 'laptop' }).getByRole('button', { name: 'Open in terminal' }).click();
        await page.locator('.card', { hasText: 'laptop' }).getByRole('button', { name: 'Edit' }).click();
        assert.deepEqual(await messages(page), [
            { type: 'host', alias: 'laptop', action: 'openCurrent' },
            { type: 'host', alias: 'laptop', action: 'openTerminal' },
            { type: 'host', alias: 'laptop', action: 'edit' },
        ]);

        // With "single click" in the settings, one click connects.
        await emit(page, { type: 'state', state: { ...state, clickToConnect: 'single' } });
        await clear(page);
        await page.locator('.card', { hasText: 'laptop' }).locator('.name').click();
        assert.deepEqual(await messages(page), [{ type: 'host', alias: 'laptop', action: 'openCurrent' }]);
        await emit(page, { type: 'state', state });
        await clear(page);

        // Typing searches; Enter connects to the first result, Ctrl+Enter in a new window.
        await page.locator('#search').fill('lap');
        assert.equal(await page.locator('.card').count(), 1);
        await clear(page);
        await page.keyboard.press('Control+Enter');
        assert.deepEqual(await messages(page), [{ type: 'host', alias: 'laptop', action: 'open' }]);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#search').inputValue(), '');

        // The "down" counter shows only hosts that are down.
        await page.getByRole('button', { name: '1 down' }).click();
        assert.deepEqual([...new Set(await page.locator('.card .name').allInnerTexts())], ['db']);
        await page.getByRole('button', { name: '1 down' }).click();

        // Folding a section, and the startup preference.
        await page.locator('.section-head button.fold', { hasText: 'Other hosts' }).click();
        assert.equal(await page.locator('.card', { hasText: 'laptop' }).count(), 0);
        await clear(page);
        await page.locator('#openOnStartup').uncheck();
        await page.getByRole('button', { name: 'Check Status' }).click();
        await page.getByRole('button', { name: 'Add Host' }).click();
        assert.deepEqual(await messages(page), [{ type: 'openOnStartup', value: false }, { type: 'checkStatus' }, { type: 'addHost' }]);

        // Arrow keys move between cards.
        await page.locator('.card').first().focus();
        await page.keyboard.press('ArrowRight');
        assert.equal(await page.evaluate(() => document.activeElement.dataset.alias), 'db');
    });
});

test('Test connection: steps with marks, fix buttons and the report', { skip: skipReason }, async () => {
    await withPage('test-connection/test-connection.html', { width: 900, height: 700 }, async (page) => {
        await emit(page, {
            type: 'state',
            alias: 'web',
            label: 'Web server',
            running: false,
            fixLabels: { makePrivate: 'Make the Key Private', setUpKey: 'Set Up SSH Key…' },
            steps: [
                { id: 'config', title: 'Read the SSH configuration', status: 'ok', detail: 'deploy@web:22' },
                { id: 'key', title: 'Check the key file', status: 'fail', detail: 'Other users can read it.', fixes: ['makePrivate'] },
                { id: 'login', title: 'Log in with a key', status: 'skip', detail: 'Skipped' },
            ],
        });
        assert.equal(await page.locator('h1').innerText(), 'Test connection: Web server');
        assert.deepEqual(await page.locator('.step').evaluateAll((items) => items.map((item) => item.className)), ['step ok', 'step fail', 'step skip']);
        assert.equal(await page.locator('.step.fail .step-mark').getAttribute('aria-label'), 'Failed');
        await page.getByRole('button', { name: 'Make the Key Private' }).click();
        await page.getByRole('button', { name: 'Copy Report' }).click();
        await page.getByRole('button', { name: 'Run Again' }).click();
        assert.deepEqual((await messages(page)).slice(1), [{ type: 'fix', step: 'key', fix: 'makePrivate' }, { type: 'copy' }, { type: 'rerun' }]);

        await emit(page, { type: 'state', alias: 'web', label: 'web', running: true, fixLabels: {}, steps: [{ id: 'config', title: 'Read', status: 'running' }] });
        assert.equal(await page.getByRole('button', { name: 'Testing…' }).isDisabled(), true);
    });
});

test('What\'s New lists features with a button each', { skip: skipReason }, async () => {
    await withPage('whats-new/whats-new.html', { width: 900, height: 700 }, async (page) => {
        await emit(page, { type: 'releases', releases: [{ version: '9.9.9', features: [{ title: 'Home', description: 'A page.', button: 'Open Home' }] }] });
        assert.equal(await page.locator('h2').innerText(), 'Version 9.9.9');
        await page.getByRole('button', { name: 'Open Home' }).click();
        assert.deepEqual((await messages(page)).at(-1), { type: 'try', release: 0, feature: 0 });
    });
});

test('Settings › Shortcuts lists the keys and opens VS Code\'s keyboard shortcuts', { skip: skipReason }, async () => {
    const browser = await launchBrowser();
    try {
        const page = await browser.newPage({ viewport: { width: 1000, height: 750 } });
        await openSettings(page);
        await emit(page, { type: 'state', settings: { provider: 'local', shortcuts: SHORTCUTS }, status: 'Local only' });
        await page.getByRole('button', { name: 'Shortcuts', exact: true }).click();
        const rows = await page.locator('.shortcut-table tr').allInnerTexts();
        assert.equal(rows.length, SHORTCUTS.length);
        assert.match(rows.find((row) => row.includes('favorites')), /Ctrl\+D/);
        await page.getByRole('button', { name: 'Customize in VS Code…' }).click();
        assert.deepEqual((await messages(page)).at(-1), { type: 'action', action: 'openKeybindings' });
    } finally {
        await browser.close();
    }
});
