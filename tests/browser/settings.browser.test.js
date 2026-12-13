'use strict';
// Settings editor Webview: provider cards, credential fields, navigation,
// operation feedback and responsive layout.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { skipReason, launchBrowser, emit, applyTheme } = require('./harness');
const { openSettings } = require('./pages');

const theme = {
    'editor-background': '#1e1e1e',
    'editor-foreground': '#dedede',
    descriptionForeground: '#b8b8b8',
    'panel-border': '#414141',
    'button-background': '#0078d4',
    'button-foreground': '#ffffff',
    'button-hoverBackground': '#1683d8',
    'button-secondaryBackground': '#333333',
    'button-secondaryForeground': '#dedede',
    'list-hoverBackground': '#2a2d2e',
    'list-activeSelectionBackground': '#283849',
    'list-activeSelectionForeground': '#ffffff',
    'list-inactiveSelectionBackground': '#253344',
    focusBorder: '#60a5fa',
    'textLink-foreground': '#75b6f9',
    'input-background': '#303030',
    'input-foreground': '#dedede',
    'input-border': '#444444',
    'sideBar-background': '#252526',
    errorForeground: '#f87171',
    'font-size': '14px',
    'font-family': 'system-ui',
};

async function withSettingsPage(viewport, run) {
    const browser = await launchBrowser();
    try {
        const page = await browser.newPage({ viewport });
        const pageErrors = [];
        page.on('pageerror', (error) => pageErrors.push(String(error)));
        page.setDefaultTimeout(2500);
        await openSettings(page);
        await applyTheme(page, theme);
        await run(page);
        assert.deepEqual(pageErrors, []);
    } finally {
        await browser.close();
    }
}

const messages = (page) => page.evaluate(() => window.messages);
const lastMessage = (page) => page.evaluate(() => window.messages.at(-1));
const fitsHorizontally = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('every storage provider card collects its fields and the master key', { skip: skipReason }, async () => {
    await withSettingsPage({ width: 1000, height: 750 }, async (page) => {
        await emit(page, { type: 'state', settings: { provider: 'local', interval: 300 }, status: 'Local only' });
        const providers = {
            local: {},
            vscode: {},
            folder: { 'Existing absolute folder path': '/tmp/test' },
            webdav: { 'Full HTTPS file URL': 'https://example.org/ssh.json', Username: 'test', 'WebDAV password': 'password' },
            gist: { 'Existing secret gist ID': 'abcdef', 'GitHub token with gist access': 'token' },
            sftp: { 'SSH host alias': 'server', 'Absolute remote file path': '/home/user/file.json' },
            s3: { Bucket: 'example-bucket', 'Access key ID': 'EXAMPLE', 'Secret access key': 'secret' },
        };
        for (const [provider, fields] of Object.entries(providers)) {
            await page.locator(`[data-provider="${provider}"]`).click();
            assert.equal(await page.locator('[data-provider][aria-pressed=true]').count(), 1);
            for (const [label, value] of Object.entries(fields)) {
                await page.getByLabel(label).fill(value);
            }
            if (provider === 'local') {
                assert.equal(await page.locator('input[type=password]').count(), 0);
            } else {
                await page.getByLabel('Master key').fill('master');
            }
            await page.getByRole('button', { name: 'Test connection' }).click();
            const message = await lastMessage(page);
            assert.equal(message.value.provider, provider);
            if (provider !== 'local') assert.equal(message.value.passphrase, 'master');
            await emit(page, { type: 'result', ok: true, message: 'Checked' });
            assert.equal(await page.locator('#feedback').innerText(), 'Checked');
        }

        await page.setViewportSize({ width: 400, height: 750 });
        assert.equal(await fitsHorizontally(page), true);

        if (process.env.SCREENSHOT_DIR) {
            await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'settings-narrow.png'), fullPage: true });
            await page.setViewportSize({ width: 1200, height: 1000 });
            await page.locator('[data-provider=gist]').click();
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, 'settings.png'), fullPage: true });
        }
    });
});

test('settings sections save, clear secrets and report progress', { skip: skipReason }, async () => {
    await withSettingsPage({ width: 1000, height: 750 }, async (page) => {
        await emit(page, {
            type: 'state',
            settings: { provider: 'local', interval: 300, drag: { grouping: true, dissolve: true }, counts: { hosts: 41 } },
            status: 'Local only',
        });

        // Secrets are posted once and cleared from the form after a successful save.
        await page.locator('[data-provider=webdav]').click();
        await page.getByLabel('Full HTTPS file URL').fill('https://example.org/config.json');
        await page.getByLabel('WebDAV password').fill('secret key');
        await page.getByLabel('Master key').fill('private passphrase');
        await page.getByRole('button', { name: 'Save changes' }).click();
        assert.ok((await messages(page)).some((m) => m.type === 'saveSync' && m.value.secret === 'secret key' && m.value.passphrase === 'private passphrase'));
        await emit(page, { type: 'result', ok: true, saved: true, message: 'Saved' });
        assert.equal(await page.getByLabel('WebDAV password').inputValue(), '');

        await page.getByRole('button', { name: 'Backups', exact: true }).click();
        await page.getByRole('button', { name: 'Restore local backup', exact: true }).click();
        assert.ok((await messages(page)).some((m) => m.action === 'restoreLocalBackup'));
        await emit(page, { type: 'result', ok: true, message: 'Action finished' });

        await page.getByRole('button', { name: 'Drag & drop', exact: true }).click();
        await page.getByLabel('Enable host-on-host grouping').uncheck();
        await page.getByRole('button', { name: 'Save grouping settings' }).click();
        assert.ok((await messages(page)).some((m) => m.type === 'saveDrag' && m.value.grouping === false));
        await emit(page, { type: 'result', ok: true, message: 'Saved' });

        await page.getByRole('button', { name: 'Appearance', exact: true }).click();
        await page.getByLabel('Default host icon').selectOption('server');
        await page.getByLabel('List density').selectOption('comfortable');
        await page.getByLabel('Choose host icons from their names').uncheck();
        await page.getByRole('button', { name: 'Save changes' }).click();
        assert.ok((await messages(page)).some((m) => m.type === 'savePreferences' && m.value.icon === 'server' && m.value.density === 'comfortable'
            && m.value.autoIcons === false && m.value.showDetails === true));
        await emit(page, { type: 'result', ok: true, message: 'Saved' });

        // Busy state disables buttons and feedback appears below them.
        await page.getByRole('button', { name: 'Cloud sync', exact: true }).click();
        await page.getByRole('button', { name: 'Test connection' }).click();
        assert.ok((await messages(page)).some((m) => m.type === 'testSync'));
        assert.equal(await page.locator('#feedback').innerText(), 'Testing connection and encryption…');
        assert.equal(await page.getByRole('button', { name: 'Save changes' }).isDisabled(), true);
        assert.equal(await page.evaluate(() => document.querySelector('#feedback').getBoundingClientRect().top
            >= document.querySelector('button:disabled').getBoundingClientRect().top), true);
        await emit(page, { type: 'result', ok: false, message: 'Storage HTTP 401' });
        assert.equal(await page.locator('#feedback').innerText(), 'Storage HTTP 401');
        assert.equal(await page.getByRole('button', { name: 'Test connection' }).isEnabled(), true);
        await page.getByRole('button', { name: 'Test connection' }).click();
        await emit(page, { type: 'result', ok: true, message: 'Connection verified. Settings were not changed.' });
        assert.equal(await page.locator('#feedback').innerText(), 'Connection verified. Settings were not changed.');

        await page.setViewportSize({ width: 400, height: 700 });
        assert.equal(await fitsHorizontally(page), true);
    });
});

test('logo, About page and the double-click preference', { skip: skipReason }, async () => {
    await withSettingsPage({ width: 1000, height: 750 }, async (page) => {
        await emit(page, { type: 'state', settings: { provider: 'local', interval: 300, version: '9.9.9' }, status: 'Local only' });
        // The logo loads under the Content Security Policy.
        const logoLoaded = (selector) => page.locator(selector).evaluate((image) => image.complete && image.naturalWidth > 0);
        assert.equal(await logoLoaded('#logo'), true);

        await page.getByRole('button', { name: 'About', exact: true }).click();
        assert.equal(await logoLoaded('.about-logo'), true);
        assert.match(await page.locator('.about-brand').innerText(), /SSH Organizer\s+Version 9\.9\.9 · by Flentem B\.V\./);
        await page.getByRole('link', { name: 'Flentem B.V.' }).click();
        assert.ok((await messages(page)).some((m) => m.type === 'action' && m.action === 'openPublisherWebsite'));
        await emit(page, { type: 'result', ok: true, message: 'Action finished' });
        await page.getByRole('button', { name: 'Visit website' }).click();
        assert.ok((await messages(page)).some((m) => m.type === 'action' && m.action === 'openWebsite'));
        await emit(page, { type: 'result', ok: true, message: 'Action finished' });

        await page.getByRole('button', { name: 'General', exact: true }).click();
        const clickToConnect = page.getByLabel('Connect to a host with');
        assert.equal(await clickToConnect.inputValue(), 'double');
        await clickToConnect.selectOption('never');
        await page.getByRole('button', { name: 'Save preferences' }).click();
        assert.ok((await messages(page)).some((m) => m.type === 'savePreferences' && m.value.clickToConnect === 'never'));
    });
});

test('tags page: add, recolor, rename and save tags', { skip: skipReason }, async () => {
    await withSettingsPage({ width: 1000, height: 750 }, async (page) => {
        await emit(page, { type: 'state', settings: { provider: 'local', interval: 300, tags: [{ name: 'php8', color: '#60a5fa' }], tagUsage: { php8: 3, legacy: 2 } }, status: 'Local only' });
        await page.getByRole('button', { name: 'Tags', exact: true }).click();
        assert.equal(await page.locator('.tag-row').count(), 1);
        assert.equal(await page.locator('.tag-count').first().innerText(), '3 hosts');
        await page.locator('.tag-row input[type=text]').first().fill('php');
        await page.getByRole('button', { name: 'Add tag' }).click();
        await page.locator('.tag-row input[type=text]').nth(1).fill('acme');
        await page.locator('.tag-row input[type=color]').nth(1).fill('#f87171');
        await page.getByRole('button', { name: 'Give it a color' }).click();
        await page.getByRole('button', { name: 'Save tags' }).click();
        assert.deepEqual((await messages(page)).find((m) => m.type === 'saveTags').value, [
            { name: 'php', color: '#60a5fa', previous: 'php8' },
            { name: 'acme', color: '#f87171' },
            { name: 'legacy', color: '#facc15', previous: 'legacy' },
        ]);
    });
});

test('context menu page: hide menu items and choose the menu style', { skip: skipReason }, async () => {
    const { MENU_LAYOUT } = require('../../src/webviews/sidebar/row-actions');
    await withSettingsPage({ width: 1000, height: 750 }, async (page) => {
        await emit(page, { type: 'state', settings: { provider: 'local', interval: 300, menuLayout: MENU_LAYOUT, preferences: { hiddenMenuItems: ['host.openLink'] } }, status: 'Local only' });
        await page.getByRole('button', { name: 'Context menu', exact: true }).click();
        assert.equal(await page.getByLabel('Open link', { exact: true }).isChecked(), false);
        assert.equal(await page.getByLabel('Edit › Duplicate…').isChecked(), true);
        await page.getByLabel('Edit › Duplicate…').uncheck();
        await page.getByLabel('Right-click opens').selectOption('custom');
        await page.getByRole('button', { name: 'Save menu' }).click();
        const saved = (await messages(page)).find((m) => m.type === 'savePreferences').value;
        assert.deepEqual(saved.hiddenMenuItems, ['host.openLink', 'host.duplicateHost'], 'in menu order');
        assert.equal(saved.contextMenu, 'custom');
    });
});
