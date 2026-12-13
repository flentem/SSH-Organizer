'use strict';
// Sidebar Webview in a narrow (320px) Chromium viewport: search, drag and drop,
// context menus, forms, synchronization states and toolbar buttons.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { skipReason, launchBrowser, emit, applyTheme } = require('./harness');
const { openSidebar } = require('./pages');
const { ROW_ACTIONS, BULK_ROW_ACTIONS, MENU_LAYOUT } = require('../../src/webviews/sidebar/row-actions');

const theme = {
    'sideBar-background': '#181818',
    'sideBar-foreground': '#ddd',
    'input-background': '#333',
    'input-foreground': '#ddd',
    'menu-background': '#222',
    'menu-foreground': '#ddd',
    'menu-selectionBackground': '#2266ab',
    'menu-selectionForeground': '#fff',
    'button-background': '#2466ab',
    'button-foreground': '#fff',
};

const host = (id, group = null) => ({
    id, key: id, type: 'host', label: id + '.org', alias: id,
    target: { hostname: id + '.org', user: 'deploy', port: 2222 },
    groupId: group, children: [],
});
const group = (id, children) => ({ id, key: id, type: 'group', label: id, groupId: id, children });

let browser;
let page;
let settings;
const pageErrors = [];

async function setUp() {
    browser = await launchBrowser();
    page = await browser.newPage({ viewport: { width: 320, height: 650 } });
    page.setDefaultTimeout(4000);
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await openSidebar(page);
    await applyTheme(page, theme);
    // Most tests exercise the SSH Organizer menu; the default (VS Code's menu) has its own test.
    settings = { interval: 300, groups: [{ id: 'g', name: 'Group' }], counts: { hosts: 1, groups: 1, folders: 0 }, preferences: { contextMenu: 'custom' }, menuLayout: MENU_LAYOUT };
}

const sendRows = (rows) => emit(page, { type: 'data', rows, settings, status: 'Synced', rowActions: ROW_ACTIONS, bulkActions: BULK_ROW_ACTIONS });
const sendSingleHost = (placed = false) => {
    const row = host('h', placed ? 'g' : null);
    return sendRows([group('g', placed ? [row] : []), ...(placed ? [] : [row])]);
};
/** The labels of menu items, without the keyboard shortcut shown after some of them. */
const menuLabels = (selector) => page.locator(selector).evaluateAll((buttons) => buttons.map((button) => {
    const copy = button.cloneNode(true);
    copy.querySelector('.key-hint')?.remove();
    return copy.innerText.trim();
}));
const clearMessages = () => page.evaluate(() => { window.messages.length = 0; });
const messages = () => page.evaluate(() => window.messages);
const tipText = () => page.locator('#dragTip').innerText();

/** Choose an item inside a submenu of the open SSH Organizer menu, e.g. Edit › SSH connection…. */
async function chooseFromSubmenu(submenu, item) {
    await page.locator('.menu:not(.sub) > button', { hasText: submenu }).first().click();
    await page.locator('.menu.sub button', { hasText: item }).first().click();
}

async function startDrag(selector) {
    const box = await page.locator(selector).boundingBox();
    await page.mouse.move(box.x + 75, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(box.x + 95, box.y + 12, { steps: 6 });
    await page.waitForTimeout(100);
}

async function hoverOver(selector, xOffset = 80, yOffset = 12) {
    const box = await page.locator(selector).boundingBox();
    const x = box.x + xOffset;
    const y = box.y + yOffset;
    await page.mouse.move(x, y, { steps: 12 });
    await page.mouse.move(x + 1, y);
    await page.waitForTimeout(80);
}

async function finishDrag() {
    await page.mouse.up();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#dragTip').isHidden(), true);
    assert.equal(await page.locator('.group-eligible').count(), 0);
}

async function assertMovedTo(destinationGroup) {
    const all = await messages();
    assert.ok(all.some((m) => m.type === 'move' && m.host === 'h' && m.destinationGroup === destinationGroup), JSON.stringify(all));
}

test('sidebar Webview behaviour at 320px', { skip: skipReason }, async (t) => {
    await setUp();
    try {
    await t.test('search bar is permanent and posts queries', async () => {
        await sendSingleHost();
        assert.equal(await page.locator('#q').isVisible(), true);
        assert.equal(await page.locator('body').evaluate((element) => getComputedStyle(element).padding), '0px');
        await page.locator('#q').fill('example');
        assert.ok((await messages()).some((m) => m.type === 'search' && m.q === 'example'));
        await page.locator('#q').fill('');
    });

    await t.test('drag a host into a group and back out', async () => {
        await clearMessages();
        await startDrag('.row.host');
        await hoverOver('.row.group');
        assert.equal(await tipText(), 'Move into Group');
        await finishDrag();
        await assertMovedTo('g');

        await sendSingleHost(true);
        await page.locator('.row.group').click();
        await clearMessages();
        await startDrag('.row.host');
        await hoverOver('.row.group', 4);
        assert.match(await tipText(), /Ungroup/);
        await finishDrag();
        await assertMovedTo(null);
    });

    await t.test('dropping on an ungrouped host row moves to the root level', async () => {
        await sendRows([group('g', [host('h', 'g')]), host('h2')]);
        await clearMessages();
        await startDrag('.row.host >> nth=0');
        await hoverOver('.row.host >> nth=1');
        assert.match(await tipText(), /Ungroup/);
        assert.equal(await page.locator('.row.drop-insert').count(), 1);
        await finishDrag();
        await assertMovedTo(null);
    });

    await t.test('same-level hover never groups; only the folder-plus target does', async () => {
        await sendRows([host('h'), host('h2')]);
        await clearMessages();
        const before = await page.locator('.row.host >> nth=1').boundingBox();
        await startDrag('.row.host >> nth=0');
        await hoverOver('.row.host >> nth=1');
        await page.waitForTimeout(800);
        assert.equal(await tipText(), 'Already ungrouped');
        await finishDrag();
        assert.equal((await messages()).some((m) => m.type === 'move'), false);

        await clearMessages();
        await startDrag('.row.host >> nth=0');
        await hoverOver('.row.host >> nth=1');
        assert.deepEqual(await page.locator('.row.host >> nth=1').boundingBox(), before, 'rows must not shift while dragging');
        await hoverOver('.row.host >> nth=1 >> .group-drop-icon', 10, 10);
        assert.equal(await tipText(), 'Create unnamed group');
        assert.equal(await page.locator('.group-drop-icon.active').count(), 1);
        const tipFits = await page.locator('#dragTip').evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return rect.width > 100 && rect.height < 35
                && rect.right <= document.documentElement.clientWidth - 3 && rect.left >= 3
                && element.scrollWidth <= element.clientWidth;
        });
        assert.equal(tipFits, true, 'tooltip must stay on one line inside the Webview');
        await finishDrag();
        assert.ok((await messages()).some((m) => m.type === 'move' && m.target === 'h2' && m.independent === false));
    });

    await t.test('horizontal position selects the nesting level', async () => {
        settings.groups.push({ id: 'sub', name: 'Group / Sub', parent: 'g' });
        await sendRows([group('g', [group('sub', [host('h', 'sub'), host('h2', 'sub')])])]);
        await emit(page, { type: 'revealGroup', key: 'sub' });

        await clearMessages();
        await startDrag('.row.host >> nth=0');
        await hoverOver('.row.host >> nth=1', 18);
        assert.equal(await tipText(), 'Move into Group');
        await finishDrag();
        await assertMovedTo('g');

        await clearMessages();
        await startDrag('.row.host >> nth=0');
        await hoverOver('.row.host >> nth=1', 4);
        assert.match(await tipText(), /Ungroup/);
        await finishDrag();
        await assertMovedTo(null);
    });

    await t.test('custom context menu is left-aligned with a red Delete action', async () => {
        await sendSingleHost();
        await page.locator('.row.host').click({ button: 'right' });
        const deleteButton = page.getByRole('button', { name: 'Delete host', exact: true });
        assert.equal(await deleteButton.isVisible(), true);
        assert.equal(await deleteButton.locator('svg').count(), 1);
        // Newer Chromium versions report `justify-content: flex-start` as `flow-start`.
        const aligned = await page.locator('.menu button').evaluateAll((buttons) => buttons.every(
            (button) => ['flex-start', 'flow-start', 'start'].includes(getComputedStyle(button).justifyContent)
                && getComputedStyle(button).textAlign === 'left',
        ));
        assert.equal(aligned, true);
        const iconPositions = await page.locator('.menu button > svg:first-child').evaluateAll(
            (icons) => icons.map((icon) => icon.getBoundingClientRect().left),
        );
        assert.ok(iconPositions.length > 5 && Math.max(...iconPositions) - Math.min(...iconPositions) < 1, String(iconPositions));
        assert.equal(await deleteButton.evaluate((element) => getComputedStyle(element).color), 'rgb(248, 113, 113)');
    });

    await t.test('edit and duplicate forms', async () => {
        await chooseFromSubmenu('Edit', 'SSH connection…');
        assert.equal(await page.getByRole('heading', { name: 'Edit SSH connection' }).isVisible(), true);
        assert.equal(await page.getByText('Hostname or IP address', { exact: true }).locator('input').inputValue(), 'h.org');
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        assert.ok((await messages()).some((m) => m.type === 'form' && m.action === 'editHost' && m.value.port === 2222));
        await emit(page, { type: 'formResult', ok: true });

        await page.locator('.row.host').click({ button: 'right' });
        await chooseFromSubmenu('Edit', 'Duplicate…');
        assert.equal(await page.getByText('SSH alias', { exact: true }).locator('input').inputValue(), 'h-copy');
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();

        await page.locator('.row.host').click({ button: 'right' });
        await page.getByRole('button', { name: 'Delete host', exact: true }).click();
        assert.ok((await messages()).some((m) => m.type === 'action' && m.action === 'deleteHost'));
    });

    await t.test('color submenu and settings button', async () => {
        await page.locator('.row.host').hover();
        await page.getByRole('button', { name: 'More actions (Alt-click for alternative menu)' }).click();
        await page.getByRole('button', { name: 'Color', exact: true }).click();
        await page.getByRole('button', { name: 'Blue', exact: true }).click();
        assert.ok((await messages()).some((m) => m.type === 'form' && m.value === '#60a5fa'));
        await page.locator('#settings').click();
        assert.ok((await messages()).some((m) => m.type === 'action' && m.action === 'configureSync'));
    });

    await t.test('every synchronization state is explicit and accessible', async () => {
        for (const kind of ['disabled', 'idle', 'success', 'ready', 'pending', 'syncing', 'error', 'conflict']) {
            settings.syncIndicator = { kind, text: kind, detail: 'Details: ' + kind, pending: ['pending', 'error', 'conflict'].includes(kind) };
            await sendSingleHost();
            assert.equal(await page.locator('#sync').getAttribute('data-state'), kind);
            assert.equal(await page.locator('#sync').getAttribute('title'), 'Details: ' + kind);
            assert.equal(await page.locator('#status').innerText(), kind);
            assert.equal(await page.locator('#sync').isDisabled(), ['disabled', 'syncing'].includes(kind));
        }
    });

    await t.test('refresh animation lasts until the host confirms', async () => {
        await page.locator('#refresh').click();
        assert.equal(await page.locator('#refresh').evaluate((element) => element.classList.contains('spinning')), true);
        // The icon spins in place: its center stays put during the rotation.
        const centers = [];
        for (let sample = 0; sample < 6; sample++) {
            centers.push(await page.locator('#refresh svg').evaluate((icon) => {
                const box = icon.getBoundingClientRect();
                return [box.left + box.width / 2, box.top + box.height / 2];
            }));
            await page.waitForTimeout(70);
        }
        for (const [x, y] of centers) {
            assert.ok(Math.abs(x - centers[0][0]) < 0.5 && Math.abs(y - centers[0][1]) < 0.5, JSON.stringify(centers));
        }
        await page.waitForTimeout(500);
        assert.equal(await page.locator('#refresh').isDisabled(), true);
        await emit(page, { type: 'refreshResult' });
        await page.waitForTimeout(100);
        assert.equal(await page.locator('#refresh').isEnabled(), true);
    });

    await t.test('add host form posts a validated request', async () => {
        await page.locator('#newHost').click();
        assert.equal(await page.getByRole('heading', { name: 'Add SSH host' }).isVisible(), true);
        await page.getByText('Connection name / SSH alias', { exact: true }).locator('input').fill('new-server');
        await page.getByText('Hostname or IP address', { exact: true }).locator('input').fill('example.org');
        await page.getByText('SSH username (optional)', { exact: true }).locator('input').fill('deploy');
        await page.getByText('Remote folder (optional)', { exact: true }).locator('input').fill('/var/www');
        await page.getByRole('button', { name: 'Add host', exact: true }).click();
        assert.ok((await messages()).some((m) => m.type === 'form' && m.action === 'newHost'
            && m.value.alias === 'new-server' && m.value.port === 22 && m.value.hostname === 'example.org'));
        await emit(page, { type: 'formResult', ok: true });
        assert.equal(await page.locator('.formbox').count(), 0);
    });

    await t.test('copy actions: a Copy submenu for hosts, a direct item for folders', async () => {
        const folder = { id: 'f', key: 'f', type: 'folder', label: '/srv/app', children: [] };
        await sendRows([{ ...host('web'), children: [folder] }]);
        await page.locator('.row.host').click({ button: 'right' });
        const menuItems = () => menuLabels('.menu:not(.sub) > button');
        assert.ok((await menuItems()).includes('Copy'));
        assert.ok(!(await menuItems()).includes('Hostname'), 'copy actions are grouped');
        await page.getByRole('button', { name: 'Copy', exact: true }).click();
        // At 320px the submenu replaces the main menu and offers a way back.
        assert.deepEqual(await menuLabels('.menu.sub button'), ['Back to actions', 'Hostname', 'SSH alias', 'SSH command', 'SSH config']);
        await clearMessages();
        await page.locator('.menu.sub button', { hasText: 'SSH command' }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'action'), [{ type: 'action', action: 'copySshCommand', id: 'web' }]);

        await page.locator('.row.host .chev').click();
        await page.locator('.row.folder').click({ button: 'right' });
        assert.ok((await menuItems()).includes('Copy path'));
        await page.keyboard.press('Escape');
    });

    await t.test('notes and links: form, note icon with tooltip, link item only when set', async () => {
        await sendRows([{ ...host('web'), description: 'web', note: 'Customer: Acme\n<b>not bold</b>', link: 'https://admin.example.com', lastConnected: Date.now() - 2 * 3600 * 1000 }, host('db')]);
        const web = page.locator('.row.host', { hasText: 'web.org' });
        assert.equal(await web.locator('.note-indicator').count(), 1);
        assert.equal(await page.locator('.row.host', { hasText: 'db.org' }).locator('.note-indicator').count(), 0);

        // Hovering: the note icon makes way for the buttons, and a hover card appears.
        await page.mouse.move(300, 600);
        await web.hover();
        assert.equal(await web.locator('.note-indicator').isVisible(), false);
        assert.equal(await web.getAttribute('title'), null, 'no plain browser tooltip');
        assert.equal(await page.locator('.hover-card').isVisible(), false, 'the card waits a moment');
        await page.waitForTimeout(650);
        const card = page.locator('.hover-card');
        assert.equal(await card.isVisible(), true);
        assert.match(await card.locator('.hover-title').innerText(), /^web\.org\s*web$/);
        assert.equal(await card.locator('.hover-detail').innerText(), 'deploy@web.org:2222');
        assert.equal(await card.locator('.hover-note').innerText(), 'Customer: Acme\n<b>not bold</b>', 'notes are shown as text');
        assert.equal(await card.locator('.hover-note b').count(), 0);
        assert.equal(await card.locator('.hover-link').innerText(), 'https://admin.example.com');
        assert.equal(await card.locator('.hover-time').innerText(), 'Last connected 2 hours ago');
        const box = await card.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= 320, 'the card stays inside the sidebar');
        await page.mouse.move(300, 600);
        assert.equal(await card.isVisible(), false);

        const menuItems = () => menuLabels('.menu:not(.sub) > button');
        await page.locator('.row.host', { hasText: 'db.org' }).click({ button: 'right' });
        assert.ok(!(await menuItems()).includes('Open link'));
        await page.keyboard.press('Escape');

        await web.click({ button: 'right' });
        assert.ok((await menuItems()).includes('Open link'));
        await chooseFromSubmenu('Edit', 'Notes and link…');
        assert.equal(await page.locator('.formbox textarea').inputValue(), 'Customer: Acme\n<b>not bold</b>');
        await page.locator('.formbox textarea').fill('Line one\nLine two');
        await page.getByText('Link (optional)').locator('input').fill('https://panel.example.com');
        await clearMessages();
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'form'),
            [{ type: 'form', action: 'notes', id: 'web', value: { note: 'Line one\nLine two', link: 'https://panel.example.com' } }]);
        await emit(page, { type: 'formResult', ok: true });
    });

    await t.test('host forms: key file with Browse, jump host with suggestions', async () => {
        await sendRows([{ ...host('web'), sshOptions: { identityFile: '~/.ssh/web', proxyJump: 'bastion', multipleIdentityFiles: true } }, host('bastion')]);

        // A new host: the section starts closed; Browse asks the extension for a file.
        await page.locator('#newHost').click();
        assert.equal(await page.locator('.formbox details').evaluate((details) => details.open), false);
        await page.getByText('Key file and jump host').click();
        await clearMessages();
        await page.getByRole('button', { name: 'Browse…' }).click();
        assert.deepEqual(await messages(), [{ type: 'pickIdentityFile' }]);
        await emit(page, { type: 'identityFile', path: '~/.ssh/picked' });
        assert.equal(await page.getByText('SSH key file (optional)').locator('input').inputValue(), '~/.ssh/picked');
        assert.deepEqual(await page.locator('#known-hosts option').evaluateAll((options) => options.map((option) => option.value)), ['bastion', 'web']);
        await page.getByText('Jump host (optional)').locator('input').fill('bastion');
        await page.getByText('Connection name / SSH alias', { exact: true }).locator('input').fill('new-one');
        await page.getByText('Hostname or IP address', { exact: true }).locator('input').fill('new.example.org');
        await clearMessages();
        await page.getByRole('button', { name: 'Add host', exact: true }).click();
        const sent = (await messages()).find((m) => m.type === 'form');
        assert.equal(sent.value.identityFile, '~/.ssh/picked');
        assert.equal(sent.value.proxyJump, 'bastion');
        await emit(page, { type: 'formResult', ok: true });

        // Editing: existing values are filled in and the section is open.
        await page.locator('.row.host', { hasText: 'web.org' }).click({ button: 'right' });
        await chooseFromSubmenu('Edit', 'SSH connection…');
        assert.equal(await page.locator('.formbox details').evaluate((details) => details.open), true);
        assert.equal(await page.getByText('SSH key file (optional)').locator('input').inputValue(), '~/.ssh/web');
        assert.equal(await page.getByText('Jump host (optional)').locator('input').inputValue(), 'bastion');
        assert.equal(await page.getByText('This host has several key files').count(), 1);
        await page.getByRole('button', { name: 'Cancel' }).click();
    });

    await t.test('groups get a connection warning from their menu and show its icon', async () => {
        await sendRows([{ ...group('prod', [host('web', 'prod')]), warning: 'danger' }, group('test', [])]);
        assert.equal(await page.locator('.row.group', { hasText: 'prod' }).locator('.warning-indicator.danger').count(), 1);
        assert.equal(await page.locator('.row.group', { hasText: 'test' }).locator('.warning-indicator').count(), 0);
        await clearMessages();
        await page.locator('.row.group', { hasText: 'test' }).click({ button: 'right' });
        await page.getByRole('button', { name: 'Connection warning' }).click();
        await page.locator('.menu.sub button', { hasText: 'Caution (yellow)' }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'form'), [{ type: 'form', action: 'warning', id: 'test', value: 'caution' }]);
        await emit(page, { type: 'formResult', ok: true });
    });

    await t.test('hosts with an open window show a green dot and say so on hover', async () => {
        await sendRows([{ ...host('web'), openWindow: true }, host('db')]);
        assert.equal(await page.locator('.row.host', { hasText: 'web.org' }).locator('.open-dot').count(), 1);
        assert.equal(await page.locator('.row.host', { hasText: 'db.org' }).locator('.open-dot').count(), 0);
        await page.mouse.move(300, 600);
        await page.locator('.row.host', { hasText: 'web.org' }).hover();
        await page.waitForTimeout(650);
        assert.match(await page.locator('.hover-open').innerText(), /Open in a VS Code window/);
        await page.mouse.move(300, 600);
    });

    await t.test('saved commands: edit the list and run one from the menu', async () => {
        await sendRows([{ ...host('web'), commands: [{ name: 'Restart PHP', command: 'sudo systemctl restart php-fpm' }] }, host('db')]);
        const menuItems = () => menuLabels('.menu:not(.sub) > button');
        await page.locator('.row.host', { hasText: 'db.org' }).click({ button: 'right' });
        assert.ok(!(await menuItems()).includes('Run command'), 'no commands, no Run command item');
        await page.keyboard.press('Escape');

        await page.locator('.row.host', { hasText: 'web.org' }).click({ button: 'right' });
        await page.getByRole('button', { name: 'Run command' }).click();
        await clearMessages();
        await page.locator('.menu.sub button', { hasText: 'Restart PHP' }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'form'), [{ type: 'form', action: 'runCommand', id: 'web', value: 0 }]);
        await emit(page, { type: 'formResult', ok: true });

        await page.locator('.row.host', { hasText: 'web.org' }).click({ button: 'right' });
        await chooseFromSubmenu('Edit', 'Saved commands…');
        assert.equal(await page.locator('.list-card').count(), 1);
        await page.getByRole('button', { name: 'Add command' }).click();
        await page.locator('.list-card').nth(1).getByText('Name').locator('input').fill('Errors');
        await page.locator('.list-card').nth(1).getByText('Command', { exact: true }).locator('input').fill('tail -f /var/log/nginx/error.log');
        await page.locator('.list-card').nth(1).getByText('Run as root (through sudo)').locator('input').check();
        await page.locator('.list-card').nth(1).getByText('After it ran').locator('select').selectOption('close');
        await page.locator('.list-card').first().getByRole('button', { name: 'Remove' }).click();
        await clearMessages();
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        assert.deepEqual((await messages()).find((m) => m.type === 'form').value, [{ name: 'Errors', command: 'tail -f /var/log/nginx/error.log', root: true, after: 'close' }]);
        await emit(page, { type: 'formResult', ok: true });
    });

    await t.test('port forwards: four fields per entry and a start submenu', async () => {
        await sendRows([{ ...host('db'), forwards: [{ name: 'Database', localPort: 15432, remoteHost: 'localhost', remotePort: 5432 }] }]);
        await page.locator('.row.host').click({ button: 'right' });
        await page.getByRole('button', { name: 'Start port forward' }).click();
        await clearMessages();
        await page.locator('.menu.sub button', { hasText: 'Database (15432)' }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'form'), [{ type: 'form', action: 'startForward', id: 'db', value: 0 }]);
        await emit(page, { type: 'formResult', ok: true });

        await page.locator('.row.host').click({ button: 'right' });
        await chooseFromSubmenu('Edit', 'Port forwards…');
        assert.equal(await page.locator('.list-card input').count(), 4);
        assert.equal(await page.locator('.list-card').getByText('Local port').locator('input').inputValue(), '15432');
        await clearMessages();
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        assert.deepEqual((await messages()).find((m) => m.type === 'form').value,
            [{ name: 'Database', localPort: '15432', remoteHost: 'localhost', remotePort: '5432' }]);
        await emit(page, { type: 'formResult', ok: true });
    });

    await t.test('tags: shown in the hover card; toggled for several hosts at once', async () => {
        settings = { ...settings, tags: [{ name: 'php8', color: '#60a5fa' }, { name: 'wordpress', color: '#4ade80' }] };
        await sendRows([{ ...host('web'), tags: ['php8', 'client:acme'] }, host('db')]);
        await page.mouse.move(300, 600);
        await page.locator('.row.host', { hasText: 'web.org' }).hover();
        await page.waitForTimeout(650);
        assert.deepEqual(await page.locator('.hover-tag').allInnerTexts(), ['#php8', '#client:acme']);
        await page.mouse.move(300, 600);

        await page.locator('.row.host', { hasText: 'web.org' }).click();
        await page.locator('.row.host', { hasText: 'db.org' }).click({ modifiers: ['Control'] });
        await page.locator('.row.host', { hasText: 'db.org' }).click({ button: 'right' });
        await page.getByRole('button', { name: 'Tags', exact: true }).click();
        await clearMessages();
        await page.locator('.menu.sub button', { hasText: 'wordpress' }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'bulk'), [{ type: 'bulk', action: 'tags', ids: ['web', 'db'], value: 'wordpress' }]);
        await emit(page, { type: 'formResult', ok: true });
        assert.equal(await page.locator('#q').getAttribute('placeholder'), 'Search hosts, folders, #tags…');
        delete settings.tags;
    });

    await t.test('status dots: green up, red down, grey not checked, yellow on a group with both', async () => {
        settings = { ...settings, preferences: { ...settings.preferences, checkReachability: true } };
        const statusOf = (text) => page.locator('.row', { hasText: text }).first().locator('.status-dot').getAttribute('class');
        await sendRows([
            { ...group('g', [{ ...host('web', 'g'), reachable: 'down', reachableMs: 3001, checkedAt: Date.now() - 60000 }, { ...host('db', 'g'), reachable: 'up' }]), hostCount: 2, upCount: 1, downCount: 1 },
            host('new'),
        ]);
        if (await page.locator('.row.group').getAttribute('aria-expanded') === 'false') await page.locator('.row.group .chev').click();
        assert.equal(await statusOf('web.org'), 'status-dot down');
        assert.equal(await statusOf('db.org'), 'status-dot up');
        assert.equal(await statusOf('new.org'), 'status-dot unknown');
        assert.equal(await statusOf('g'), 'status-dot mixed');
        assert.equal(await page.locator('.row.group .details').innerText(), '2 · 1 down');
        await page.mouse.move(300, 600);
        await page.locator('.row.host', { hasText: 'web.org' }).hover();
        await page.waitForTimeout(650);
        assert.match(await page.locator('.hover-unreachable').innerText(), /Not reachable.*3001 ms, checked 1 minute ago/);
        await page.mouse.move(300, 600);

        // Without the check, hosts show no dot at all.
        settings = { ...settings, preferences: { contextMenu: 'custom' } };
        await sendRows([host('web')]);
        assert.equal(await page.locator('.row.host .status-dot').count(), 0);
    });

    await t.test('rows show the icon, address, provider and tags; disabled hosts and missing keys stand out', async () => {
        settings = { ...settings, tags: [{ name: 'prod', color: '#f87171' }] };
        await sendRows([
            { ...host('db'), icon: 'database', iconColor: '#fb923c', provider: 'Hetzner', tags: ['prod', 'db'], favorite: true },
            { ...host('old'), disabled: true },
            { ...host('ci'), keyMissing: '~/.ssh/ci_key' },
        ]);
        const db = page.locator('.row.host', { hasText: 'db.org' });
        assert.deepEqual(await db.locator('.details .address, .details .tag-text').allInnerTexts(), ['deploy@db.org:2222 · Hetzner', '#prod', '#db']);
        assert.equal(await db.locator('.tag-text').first().evaluate((tag) => getComputedStyle(tag).color), 'rgb(248, 113, 113)');
        assert.equal(await db.locator('.row-icon svg').first().evaluate((icon) => getComputedStyle(icon).color), 'rgb(251, 146, 60)');
        assert.equal(await db.locator('.fav-star').count(), 1, 'favorites outside the Favorites section get a star');
        assert.equal(await db.locator('.tag-dot').count(), 0, 'the details show the tags instead of dots');
        assert.match(await page.locator('.row.host', { hasText: 'old.org' }).getAttribute('class'), /disabled/);
        assert.equal(await page.locator('.row.host', { hasText: 'ci.org' }).locator('.key-indicator').count(), 1);

        // The details can be turned off.
        settings = { ...settings, preferences: { contextMenu: 'custom', showDetails: false } };
        await sendRows([{ ...host('db'), provider: 'Hetzner', tags: ['prod'] }]);
        assert.equal(await page.locator('.row.host .details').innerText(), '');
        assert.equal(await page.locator('.row.host .tag-dot').count(), 1);
        settings = { ...settings, preferences: { contextMenu: 'custom' } };
        delete settings.tags;
    });

    await t.test('defined tags: colored dots and a Tags submenu with checks', async () => {
        settings = { ...settings, preferences: { contextMenu: 'custom', showDetails: false } };
        settings = { ...settings, tags: [{ name: 'php8', color: '#60a5fa' }, { name: 'acme', color: '#f87171' }], tagUsage: { php8: 1, acme: 1, legacy: 1 } };
        await sendRows([{ ...host('web'), tags: ['php8', 'legacy'] }, { ...host('db'), tags: ['acme'] }]);
        const web = page.locator('.row.host', { hasText: 'web.org' });
        assert.deepEqual(await web.locator('.tag-dot').evaluateAll((dots) => dots.map((dot) => getComputedStyle(dot).backgroundColor)),
            ['rgb(96, 165, 250)'], 'only defined tags get a dot');

        await web.click();
        await web.click({ button: 'right' });
        await page.getByRole('button', { name: 'Tags', exact: true }).click();
        const items = await page.locator('.menu.sub button').evaluateAll((buttons) => buttons.map((button) => [
            // Tag items start with a colored dot; an icon after the name is the checkmark.
            button.textContent.trim(), Boolean(button.querySelector(':scope > .dot') && button.querySelector(':scope > svg')),
        ]));
        assert.deepEqual(items.filter(([label]) => label !== 'Back to actions'), [['php8', true], ['acme', false], ['legacy', true], ['Manage tags…', false]]);
        await clearMessages();
        await page.locator('.menu.sub button', { hasText: 'acme' }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'form'), [{ type: 'form', action: 'tags', id: 'web', value: 'acme' }]);
        await emit(page, { type: 'formResult', ok: true });

        settings = { ...settings, preferences: { contextMenu: 'custom' } };
        delete settings.tags;
        delete settings.tagUsage;
    });

    await t.test('filter chips: tags, providers and groups with counts', async () => {
        const facets = {
            tags: [{ name: 'acme', hosts: 1 }, { name: 'php8', hosts: 2 }],
            providers: [{ name: 'AWS', hosts: 1 }, { name: 'Hetzner', hosts: 2 }],
            groups: [{ id: 'g', name: 'Group', hosts: 3 }],
        };
        await emit(page, { type: 'data', rows: [host('web'), host('db')], facets, settings, status: 'Synced', rowActions: ROW_ACTIONS, bulkActions: BULK_ROW_ACTIONS });
        assert.equal(await page.locator('#filters').isVisible(), false, 'the panel starts closed');
        await page.locator('#filter').click();
        assert.equal(await page.locator('#filters').isVisible(), true);
        const chips = () => page.locator('#filters .chip').evaluateAll((buttons) => buttons.map((button) => button.innerText.replace(/\s+/g, ' ').trim()));
        assert.deepEqual(await chips(), ['#acme 1', '#php8 2', 'AWS 1', 'Hetzner 2', 'Group 3']);

        await clearMessages();
        await page.locator('#filters .chip', { hasText: 'Hetzner' }).click();
        await page.locator('#filters .chip', { hasText: 'php8' }).click();
        const sent = (await messages()).filter((m) => m.type === 'filter').pop();
        assert.deepEqual(sent.value, { tags: ['php8'], providers: ['Hetzner'], groups: [] });
        assert.equal(await page.locator('#filters .chip', { hasText: 'Hetzner' }).getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('#filter').evaluate((button) => button.classList.contains('active')), true);

        await clearMessages();
        await page.getByRole('button', { name: 'Clear filters' }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'filter').pop().value, { tags: [], providers: [], groups: [] });
        assert.equal(await page.locator('#filter').evaluate((button) => button.classList.contains('active')), false);
        await page.getByRole('button', { name: 'Manage tags…' }).click();
        assert.ok((await messages()).some((m) => m.type === 'action' && m.action === 'manageTags'));
        await page.locator('#filter').click();
    });

    await t.test('typing selects matching rows, like a file explorer', async () => {
        const folder = { id: 'f', key: 'f', type: 'folder', label: '/srv/shop.example.com', children: [] };
        const web = { ...host('web-01', 'acme'), children: [folder] };
        await sendRows([group('acme', [web, host('web-02', 'acme')]), host('db-01'), host('mail')]);
        const selected = () => page.locator('.row.selected .label').innerText();
        const isFocused = () => page.locator('.row.selected').evaluate((element) => element === document.activeElement);

        await page.locator('.row.host', { hasText: 'mail.org' }).click();
        assert.equal(await selected(), 'mail.org');
        assert.equal(await isFocused(), true);

        // A first letter finds a host inside the collapsed group and expands it.
        assert.equal(await page.locator('.row.group').getAttribute('aria-expanded'), 'false');
        await page.keyboard.press('w');
        assert.equal(await selected(), 'web-01.org');
        assert.equal(await page.locator('.row.group').getAttribute('aria-expanded'), 'true');
        assert.equal(await isFocused(), true);
        // Repeating the letter cycles through the matches.
        await page.keyboard.press('w');
        assert.equal(await selected(), 'web-02.org');

        // After a pause, letters start a new search; several letters narrow it down.
        await page.waitForTimeout(1100);
        await page.keyboard.type('db');
        assert.equal(await selected(), 'db-01.org');
        // Folders are found by their last path segment.
        await page.waitForTimeout(1100);
        await page.keyboard.type('shop');
        assert.equal(await selected(), '/srv/shop.example.com');

        // Arrow keys move the selection; Left goes to the parent row.
        await page.keyboard.press('ArrowLeft');
        assert.equal(await selected(), 'web-01.org');
        await page.keyboard.press('ArrowDown');
        assert.equal(await selected(), '/srv/shop.example.com');
        await page.keyboard.press('End');
        assert.equal(await selected(), 'mail.org');
        await page.keyboard.press('ArrowUp');
        assert.equal(await selected(), 'db-01.org');

        // Enter connects; typing in the search box does not move the selection.
        await clearMessages();
        await page.keyboard.press('Enter');
        assert.ok((await messages()).some((m) => m.type === 'action' && m.action === 'openCurrent'));
        await page.locator('#q').focus();
        await page.keyboard.press('w');
        assert.equal(await page.locator('#q').inputValue(), 'w');
        assert.equal(await selected(), 'db-01.org');
        await page.locator('#q').fill('');
    });

    await t.test('multi-select: Ctrl and Shift click, and a menu with only shared actions', async () => {
        const folder = { id: 'f', key: 'f', type: 'folder', label: '/srv/app', children: [] };
        await sendRows([group('g', [host('a', 'g'), host('b', 'g')]), { ...host('c'), children: [folder] }, host('d')]);
        if (await page.locator('.row.group').getAttribute('aria-expanded') === 'false') await page.locator('.row.group .chev').click();
        const row = (text) => page.locator('.row', { hasText: text }).first();
        const selectedLabels = () => page.locator('.row.selected .label').allInnerTexts();
        const menuTexts = () => menuLabels('.menu:not(.sub) > button');

        await row('a.org').click();
        await row('b.org').click({ modifiers: ['Control'] });
        assert.deepEqual(await selectedLabels(), ['a.org', 'b.org']);
        await clearMessages();
        await row('b.org').click({ button: 'right' });
        assert.equal(await page.locator('.menu-title').innerText(), '2 SELECTED');
        assert.deepEqual(await menuTexts(), ['Connect in new windows', 'Open in terminals', 'Run a saved command on each…', 'Move to group', 'Toggle favorite',
            'Tags', 'Copy as SSH config', 'Color', 'Icon', 'Disable hosts', 'Enable hosts', 'Reset host organization', 'Delete hosts']);
        await page.getByRole('button', { name: 'Toggle favorite' }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'bulk'), [{ type: 'bulk', action: 'favorite', ids: ['a', 'b'], value: null }]);
        await emit(page, { type: 'formResult', ok: true });

        // Moving several hosts uses the group form.
        await row('b.org').click({ button: 'right' });
        await page.getByRole('button', { name: 'Move to group' }).click();
        await page.locator('.formbox select').selectOption('g');
        await page.getByRole('button', { name: 'Save', exact: true }).click();
        assert.ok((await messages()).some((m) => m.type === 'bulk' && m.action === 'move' && m.value === 'g' && m.ids.length === 2));
        await emit(page, { type: 'formResult', ok: true });

        // A host and a group share only the actions both support.
        await row('a.org').click();
        await row('g').click({ modifiers: ['Control'] });
        await row('a.org').click({ button: 'right' });
        assert.deepEqual(await menuTexts(), ['Copy as SSH config', 'Color']);
        await page.keyboard.press('Escape');

        // Shift+click selects a range; Escape returns to one row.
        await row('a.org').click();
        await row('d.org').click({ modifiers: ['Shift'] });
        assert.deepEqual(await selectedLabels(), ['a.org', 'b.org', 'c.org', 'd.org']);
        await page.keyboard.press('Escape');
        assert.equal((await selectedLabels()).length, 1);

        // Right-clicking a row outside the selection selects only that row.
        await row('a.org').click();
        await row('b.org').click({ modifiers: ['Control'] });
        await row('d.org').click({ button: 'right' });
        assert.deepEqual(await selectedLabels(), ['d.org']);
        assert.equal(await page.locator('.menu-title').count(), 0);
        await page.keyboard.press('Escape');

        // Ctrl+A selects every visible row; Ctrl+click never opens or expands rows.
        await row('d.org').click();
        await page.keyboard.press('Control+a');
        assert.equal((await selectedLabels()).length, await page.locator('.row').count());
        await clearMessages();
        await row('g').click({ modifiers: ['Control'] });
        assert.equal(await row('g').getAttribute('aria-expanded'), 'true');
        assert.deepEqual(await messages(), []);
    });

    await t.test('dragging a selected host drags the whole selection', async () => {
        await sendRows([group('g', []), host('a'), host('b'), host('c')]);
        await page.locator('.row.host', { hasText: 'a.org' }).click();
        await page.locator('.row.host', { hasText: 'b.org' }).click({ modifiers: ['Control'] });
        await clearMessages();
        await startDrag('.row.host >> nth=1');
        await hoverOver('.row.group');
        assert.equal(await tipText(), 'Move 2 hosts into Group');
        await finishDrag();
        const move = (await messages()).find((m) => m.type === 'move');
        assert.deepEqual(move, { type: 'move', host: 'b', hosts: ['a', 'b'], target: null, destinationGroup: 'g' });

        // Dragging a host outside the selection drags only that host.
        await clearMessages();
        await startDrag('.row.host >> nth=2');
        await hoverOver('.row.group');
        assert.equal(await tipText(), 'Move into Group');
        await finishDrag();
        assert.equal((await messages()).find((m) => m.type === 'move').hosts, undefined);
    });

    await t.test('groups can be dragged before, after and into other groups', async () => {
        const nested = { ...group('child', []), groupId: 'child' };
        await sendRows([group('one', [nested]), group('two', [])]);
        settings = { ...settings, groups: [{ id: 'one', name: 'one' }, { id: 'child', name: 'child', parent: 'one' }, { id: 'two', name: 'two' }] };
        await sendRows([group('one', [nested]), group('two', [])]);
        const groupRow = (label) => page.locator('.row.group', { hasText: label }).first();
        if (await groupRow('one').getAttribute('aria-expanded') === 'false') await groupRow('one').locator('.chev').click();

        async function dragGroup(from, to, yFraction) {
            const source = await groupRow(from).boundingBox();
            await page.mouse.move(source.x + 60, source.y + 12);
            await page.mouse.down();
            await page.mouse.move(source.x + 80, source.y + 12, { steps: 6 });
            await page.waitForTimeout(60);
            const target = await groupRow(to).boundingBox();
            await page.mouse.move(target.x + 120, target.y + target.height * yFraction, { steps: 10 });
            await page.mouse.move(target.x + 121, target.y + target.height * yFraction);
            await page.waitForTimeout(80);
            const tip = await tipText();
            await page.mouse.up();
            await page.waitForTimeout(80);
            return tip;
        }

        await clearMessages();
        assert.equal(await dragGroup('two', 'one', 0.15), 'Move before one');
        assert.equal(await dragGroup('two', 'one', 0.85), 'Move after one');
        assert.equal(await dragGroup('two', 'one', 0.5), 'Move into one');
        assert.equal(await dragGroup('one', 'child', 0.5), 'Cannot move a group into itself');
        assert.deepEqual((await messages()).filter((m) => m.type === 'moveGroup').map((m) => [m.group, m.target, m.position]),
            [['two', 'one', 'before'], ['two', 'one', 'after'], ['two', 'one', 'inside']]);
        settings = { ...settings, groups: [{ id: 'g', name: 'Group' }] };
    });

    await t.test('sort menu, and before/after drop positions in the custom order', async () => {
        await sendRows([host('a'), host('b'), host('c')]);
        await page.locator('#sort').click();
        assert.deepEqual(await page.locator('.sort-menu button').allInnerTexts(), ['Name (A–Z)', 'Newest first', 'Oldest first', 'Custom (drag to reorder)']);
        await clearMessages();
        await page.locator('.sort-menu button', { hasText: 'Custom' }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'setSort'), [{ type: 'setSort', value: 'custom' }]);

        // Without the custom order, dropping on a host of the same level changes nothing.
        await page.locator('.row.host', { hasText: 'a.org' }).click();
        await startDrag('.row.host >> nth=2');
        await hoverOver('.row.host >> nth=0', 80, 6);
        assert.equal(await tipText(), 'Already ungrouped');
        await finishDrag();

        settings = { ...settings, preferences: { ...settings.preferences, sortHosts: 'custom' } };
        await sendRows([host('a'), host('b'), host('c')]);
        await clearMessages();
        await startDrag('.row.host >> nth=2');
        await hoverOver('.row.host >> nth=0', 80, 6);
        assert.equal(await tipText(), 'Move before a.org');
        await hoverOver('.row.host >> nth=0', 80, 19);
        assert.equal(await tipText(), 'Move after a.org');
        await finishDrag();
        assert.deepEqual((await messages()).find((m) => m.type === 'move'),
            { type: 'move', host: 'c', target: null, destinationGroup: null, relativeTo: 'a', place: 'after' });
        settings = { ...settings, preferences: { contextMenu: 'custom' } };
    });

    await t.test('the menu has sections and submenus; hidden items disappear from both menus', async () => {
        settings = { ...settings, preferences: { contextMenu: 'custom', hiddenMenuItems: ['host.openTerminal', 'host.duplicateHost', 'host.move', 'host.favorite'] } };
        await sendRows([host('web')]);
        const web = page.locator('.row.host', { hasText: 'web.org' });
        const context = JSON.parse(await web.getAttribute('data-vscode-context'));
        assert.equal(context.sshOrganizerHide_openTerminal, true);
        assert.equal(context.sshOrganizerHide_duplicateHost, true);

        await web.click();
        await web.click({ button: 'right' });
        const top = await menuLabels('.menu:not(.sub) > button');
        assert.deepEqual(top, ['Connect in current window', 'Connect in new window', 'Copy', 'Tags', 'Color', 'Icon', 'Edit',
            'Test connection…', 'Set up SSH key…', 'Disable host', 'Reset host organization', 'Delete host'],
            'the Organize submenu is gone when all its items are hidden');
        assert.equal(await page.locator('.menu:not(.sub) > .menu-separator').count(), 4);
        await page.locator('.menu:not(.sub) > button', { hasText: 'Edit' }).click();
        assert.ok(!(await menuLabels('.menu.sub button')).includes('Duplicate…'));
        await page.keyboard.press('Escape');
        settings = { ...settings, preferences: { contextMenu: 'custom' } };
    });

    await t.test('connecting by double-click, single click or neither', async () => {
        const doubleClickHost = async () => {
            await clearMessages();
            await page.locator('.row.host', { hasText: 'mail.org' }).dblclick();
            return (await messages()).some((m) => m.type === 'action' && m.action === 'openCurrent');
        };
        const singleClickHost = async () => {
            await clearMessages();
            await page.locator('.row.host', { hasText: 'mail.org' }).click();
            return (await messages()).some((m) => m.type === 'action' && m.action === 'openCurrent');
        };
        await sendRows([host('mail')]);
        assert.equal(await singleClickHost(), false, 'by default a click only selects');
        assert.equal(await doubleClickHost(), true);
        settings = { ...settings, preferences: { ...settings.preferences, clickToConnect: 'single' } };
        await sendRows([host('mail')]);
        assert.equal(await singleClickHost(), true);
        settings = { ...settings, preferences: { ...settings.preferences, clickToConnect: 'never' } };
        await sendRows([host('mail')]);
        assert.equal(await singleClickHost(), false);
        assert.equal(await doubleClickHost(), false);
        settings = { ...settings, preferences: { ...settings.preferences, clickToConnect: undefined, doubleClickToConnect: false } };
        await sendRows([host('mail')]);
        assert.equal(await doubleClickHost(), false, 'the older switch still works');
        // Enter still connects.
        await page.keyboard.press('Enter');
        assert.ok((await messages()).some((m) => m.type === 'action' && m.action === 'openCurrent'));
        settings = { ...settings, preferences: { contextMenu: 'custom' } };
    });

    await t.test('by default right-click opens VS Code\'s menu; Alt opens the SSH Organizer menu', async () => {
        settings = { ...settings, preferences: {} };
        await sendRows([group('g', []), host('web')]);
        const rightClickPrevented = (selector, altKey) => page.locator(selector).evaluate((element, alt) => {
            const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, altKey: alt, clientX: 40, clientY: 40 });
            element.dispatchEvent(event);
            return event.defaultPrevented;
        }, altKey);
        // Not prevented: VS Code shows its own menu, which is not limited to the sidebar.
        assert.equal(await rightClickPrevented('.row.host', false), false);
        assert.equal(await page.locator('.menu').count(), 0);
        assert.equal(await rightClickPrevented('.row.group', false), false);
        assert.equal(await rightClickPrevented('.row.host', true), true);
        assert.equal(await page.locator('.menu').count(), 1);
        await page.keyboard.press('Escape');
        settings = { ...settings, preferences: { contextMenu: 'custom' } };
    });

    await t.test('a submenu that does not fit beside the menu overlaps it; the menu stays visible', async () => {
        await page.setViewportSize({ width: 520, height: 650 });
        await sendRows([host('web')]);
        await page.locator('.row.host').click({ button: 'right', position: { x: 160, y: 10 } });
        const copy = page.getByRole('button', { name: 'Copy', exact: true });
        await copy.hover();
        const submenu = page.locator('.menu.sub');
        assert.equal(await submenu.isVisible(), true);
        assert.equal(await page.locator('.menu:not(.sub)').evaluate((menu) => getComputedStyle(menu).visibility), 'visible');
        assert.equal(await page.getByRole('button', { name: 'Back to actions' }).count(), 0);
        const copyBox = await copy.boundingBox();
        const subBox = await submenu.boundingBox();
        assert.ok(subBox.y >= copyBox.y + copyBox.height - 1, 'opens below the Copy item, which stays uncovered');
        assert.ok(subBox.x > copyBox.x && subBox.x < copyBox.x + 40, 'indented a little');
        // Moving straight down into the submenu keeps it open; an item there works.
        await page.mouse.move(copyBox.x + 60, copyBox.y + copyBox.height / 2);
        await page.mouse.move(copyBox.x + 60, subBox.y + 12, { steps: 8 });
        assert.equal(await submenu.isVisible(), true);
        await clearMessages();
        await page.locator('.menu.sub button', { hasText: 'SSH alias' }).click();
        assert.ok((await messages()).some((m) => m.action === 'copyAlias'));
        await page.setViewportSize({ width: 320, height: 650 });
    });

    await t.test('keyboard shortcuts act on the focused row or the selection', async () => {
        await sendRows([group('g', []), { ...host('web'), commands: [{ name: 'Logs', command: 'uptime' }] }, host('db')]);
        const web = page.locator('.row.host', { hasText: 'web.org' });
        await web.click();
        const sent = async (key) => {
            await clearMessages();
            await page.keyboard.press(key);
            return (await messages()).filter((m) => m.type === 'action' || m.type === 'bulk');
        };
        assert.deepEqual(await sent('Control+Enter'), [{ type: 'action', action: 'open', id: 'web' }]);
        assert.deepEqual(await sent('Alt+Enter'), [{ type: 'action', action: 'openTerminal', id: 'web' }]);
        assert.deepEqual(await sent('Shift+Enter'), [{ type: 'action', action: 'runCommand', id: 'web' }]);
        assert.deepEqual(await sent('Control+d'), [{ type: 'action', action: 'favorite', id: 'web' }]);
        assert.deepEqual(await sent('Control+c'), [{ type: 'action', action: 'copySshCommand', id: 'web' }]);
        assert.deepEqual(await sent('Delete'), [{ type: 'action', action: 'deleteHost', id: 'web' }]);
        await page.keyboard.press('F2');
        assert.equal(await page.getByRole('heading', { name: 'Edit SSH connection' }).isVisible(), true);
        await page.keyboard.press('Escape');

        // VS Code's keybinding for Ctrl+Shift+D arrives as a message.
        await web.click();
        await emit(page, { type: 'shortcut', action: 'duplicateHost' });
        assert.equal(await page.getByText('SSH alias', { exact: true }).locator('input').inputValue(), 'web-copy');
        await page.keyboard.press('Escape');

        // Several selected hosts: one bulk action.
        await web.click();
        await page.locator('.row.host', { hasText: 'db.org' }).click({ modifiers: ['Control'] });
        assert.deepEqual(await sent('Control+Enter'), [{ type: 'bulk', action: 'open', ids: ['web', 'db'], value: null }]);

        // F2 renames a group; typing in the search box is never a shortcut.
        await page.locator('.row.group').click();
        await page.keyboard.press('F2');
        assert.equal(await page.getByRole('heading', { name: 'Rename' }).isVisible(), true);
        await page.keyboard.press('Escape');
        await page.locator('#q').focus();
        assert.deepEqual(await sent('Delete'), []);
        await page.keyboard.press('Escape');
    });

    await t.test('icon submenu: automatic, or one of the drawings', async () => {
        settings = { ...settings, iconChoices: [['server', 'Server', null], ['database', 'Database', '#fb923c']] };
        await sendRows([{ ...host('web'), icon: 'database', ownIcon: 'database' }]);
        await page.locator('.row.host').click({ button: 'right' });
        await page.getByRole('button', { name: 'Icon', exact: true }).click();
        assert.deepEqual(await menuLabels('.menu.sub button'), ['Back to actions', 'Automatic (from the name)', 'Server', 'Database']);
        assert.equal(await page.locator('.menu.sub button', { hasText: 'Database' }).locator('svg').count(), 2, 'the drawing and a check mark');
        await clearMessages();
        await page.locator('.menu.sub button', { hasText: 'Automatic' }).click();
        assert.deepEqual((await messages()).filter((m) => m.type === 'form'), [{ type: 'form', action: 'icon', id: 'web', value: null }]);
        await emit(page, { type: 'formResult', ok: true });
        delete settings.iconChoices;
    });

    await t.test('no script errors were raised', () => {
        assert.deepEqual(pageErrors, []);
    });
    } finally {
        await browser.close();
    }
});
