'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { createSyncEngine } = require('../src/sync/engine');
const { computeSyncIndicator, statusKindForError } = require('../src/sync/status');
const { createMemento, createSecretStorage } = require('./helpers/fake-vscode');

const emptySnapshot = { groups: [], hosts: {}, targets: {} };

/** One simulated computer with its own state, secrets and scripted answers. */
function createClient(initialSnapshot, answers) {
    let local = initialSnapshot;
    let status;
    const context = { globalState: createMemento(), secrets: createSecretStorage() };
    const engine = createSyncEngine(context, {
        sshConfigFile: () => '',
        localSnapshot: () => local,
        replaceLocal: async (snapshot) => { local = snapshot; },
        reportStatus: (text, kind) => { status = { text, kind }; },
        confirm: async () => answers.shift(),
        saveInterval: async () => {},
    });
    return {
        engine,
        context,
        get local() { return local; },
        set local(value) { local = value; },
        get status() { return status; },
    };
}

async function withTempDir(run) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ssh-engine-test-'));
    try {
        await run(directory);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
}

test('two folder clients: first sync asks, uploads need Sync Now, downloads apply automatically', async () => {
    await withTempDir(async (directory) => {
        const settings = { provider: 'folder', folder: directory, passphrase: 'master', interval: 0 };
        const a = createClient(emptySnapshot, ['Upload local', 'Publish']);
        const b = createClient({ ...emptySnapshot, groups: [{ id: 'b', name: 'Other' }] }, ['Download cloud']);

        await a.engine.configure(settings);
        await a.engine.synchronize(true);
        await b.engine.configure(settings);
        await b.engine.synchronize(true);
        assert.deepEqual(b.local, emptySnapshot, 'B chose to download A\'s snapshot');

        a.local = { ...emptySnapshot, groups: [{ id: 'a', name: 'New' }] };
        await a.engine.synchronize(false);
        assert.match(a.status.text, /click Sync now/);
        assert.equal(a.status.kind, 'pending');
        await a.engine.synchronize(true);

        await b.engine.synchronize(false);
        assert.deepEqual(b.local, a.local, 'remote-only changes download without asking');
        await assert.rejects(b.engine.verify({ ...settings, passphrase: 'wrong' }), /Cannot decrypt/);
    });
});

test('conflicts are reported and never resolved without the user', async () => {
    await withTempDir(async (directory) => {
        const settings = { provider: 'folder', folder: directory, passphrase: 'master', interval: 0 };
        const a = createClient(emptySnapshot, ['Upload local', 'Publish']);
        const b = createClient(emptySnapshot, []);
        await a.engine.configure(settings);
        await a.engine.synchronize(true);
        await b.engine.configure(settings);
        await b.engine.synchronize(true);
        assert.equal(b.status.kind, 'success', 'identical snapshots need no question');

        a.local = { ...emptySnapshot, groups: [{ id: 'a', name: 'From A' }] };
        b.local = { ...emptySnapshot, groups: [{ id: 'b', name: 'From B' }] };
        await a.engine.synchronize(true);
        assert.equal(a.status.kind, 'success');

        await b.engine.synchronize(false);
        assert.equal(b.status.kind, 'conflict');
        assert.deepEqual(b.local.groups, [{ id: 'b', name: 'From B' }], 'local data untouched on conflict');

        await b.engine.synchronize(true); // no answer queued -> cancelled
        assert.equal(b.status.kind, 'conflict');
        assert.equal(b.status.text, 'Sync cancelled');
    });
});

test('settings validation: credentials, distinct master key, interval and stored-secret reuse', async () => {
    await withTempDir(async (directory) => {
        const client = createClient(emptySnapshot, ['Upload local']);
        const folder = { provider: 'folder', folder: directory, interval: 300 };
        await assert.rejects(client.engine.verify({ ...folder }), /Enter an encryption passphrase/);
        await assert.rejects(client.engine.verify({ ...folder, passphrase: 'k', interval: -1 }), /Invalid sync interval/);
        await assert.rejects(client.engine.verify({ provider: 'webdav', url: 'https://example.org/x', username: 'u', passphrase: 'k', interval: 0 }), /Enter storage credentials/);
        await assert.rejects(client.engine.verify({ provider: 'gist', gistId: 'abcdef', secret: 'same', passphrase: 'same', interval: 0 }), /different encryption passphrase/);
        await assert.rejects(client.engine.verify({ provider: 'php', interval: 0 }), /Invalid storage provider/);

        await client.engine.configure({ ...folder, passphrase: 'master' });
        assert.equal(await client.context.secrets.get('sshOrganizer.providerPass'), 'master');
        // A blank master key keeps the stored one for the same location only.
        await client.engine.verify({ ...folder });
        const otherFolder = path.join(directory, 'other');
        await fs.mkdir(otherFolder);
        await assert.rejects(client.engine.verify({ ...folder, folder: otherFolder }), /Enter an encryption passphrase/);

        await client.engine.disable();
        assert.equal(client.engine.currentProvider(), 'local');
        assert.equal(await client.context.secrets.get('sshOrganizer.providerPass'), undefined);
    });
});

test('legacy custom-backend settings are removed without touching organizer data', async () => {
    const client = createClient(emptySnapshot, []);
    const { globalState, secrets } = client.context;
    await globalState.update('storageProvider', 'custom-api');
    await globalState.update('syncURL', 'https://old.example.com/sync.php');
    await globalState.update('organizer', { groups: [{ id: 'keep', name: 'Keep' }], hosts: {} });
    await secrets.store('sshOrganizer.syncToken', 'old-token');
    await client.engine.removeLegacySettings();
    assert.equal(client.engine.currentProvider(), 'local');
    assert.equal(globalState.get('syncURL'), undefined);
    assert.equal(await secrets.get('sshOrganizer.syncToken'), undefined);
    assert.deepEqual(globalState.get('organizer').groups, [{ id: 'keep', name: 'Keep' }]);
});

test('indicator distinguishes every synchronization state', () => {
    const base = { provider: 's3', hasPendingChanges: false, syncing: false, statusKind: 'idle', statusText: 'x' };
    assert.equal(computeSyncIndicator({ ...base, provider: 'local', hasPendingChanges: true }).kind, 'disabled');
    assert.equal(computeSyncIndicator({ ...base, provider: 'local', hasPendingChanges: true }).pending, false);
    assert.equal(computeSyncIndicator({ ...base, syncing: true }).kind, 'syncing');
    assert.equal(computeSyncIndicator({ ...base, statusKind: 'conflict' }).kind, 'conflict');
    assert.equal(computeSyncIndicator({ ...base, statusKind: 'error', hasPendingChanges: true }).text, 'Sync failed · pending');
    assert.equal(computeSyncIndicator({ ...base, statusKind: 'success', hasPendingChanges: true }).kind, 'pending');
    assert.equal(computeSyncIndicator({ ...base, statusKind: 'success' }).kind, 'success');
    assert.equal(computeSyncIndicator({ ...base, statusKind: 'success', provider: 'vscode' }).kind, 'ready',
        'Settings Sync success means "handed to VS Code", not "received elsewhere"');
    assert.equal(computeSyncIndicator({ ...base, statusKind: 'success', provider: 'folder' }).text, 'Saved to folder');
    assert.equal(computeSyncIndicator(base).kind, 'idle');
    assert.equal(statusKindForError('Storage HTTP 412 — remote changed; retry'), 'conflict');
    assert.equal(statusKindForError('ECONNREFUSED'), 'error');
});
