'use strict';
// Provider-independent synchronization of encrypted configuration snapshots.
//
// Model: one complete snapshot per storage location. A "baseline" remembers the hash of
// the local snapshot and the version of the remote document at the last successful
// synchronization. Comparing both against the baseline tells which side changed:
//
//   local changed | remote changed | action
//   --------------+----------------+-------------------------------------------------
//   no            | no             | nothing to do
//   yes           | no             | upload (automatic only for conditional providers)
//   no            | yes            | download
//   yes           | yes            | conflict: the user chooses (manual sync only)
//   no baseline   |                | first sync: the user chooses (manual sync only)
//
// The baseline is persisted, so pending local changes are still detected after a restart.
const { encryptSnapshot, decryptSnapshot } = require('./encryption');
const { PROVIDER_IDS, PROVIDERS_WITH_CREDENTIALS, normalizeProviderConfig, createStorageAdapter } = require('./providers');
const { SETTINGS_SYNC_KEY } = require('./providers/vscode-settings-sync');
const { validateSnapshot, hashSnapshot } = require('../organization/snapshot');

/** Storage keys; part of the compatibility contract with existing installations. */
const STATE_KEYS = Object.freeze({
    provider: 'storageProvider',
    config: 'storageConfig',
    baseline: 'storageBase',
    remoteBackup: 'storageRemoteBackup',
});
const SECRET_KEYS = Object.freeze({
    credential: 'sshOrganizer.providerSecret',
    masterKey: 'sshOrganizer.providerPass',
});
/** Settings and secrets of the discontinued custom server backend, removed on startup. */
const LEGACY_STATE_KEYS = ['syncURL', 'syncBase', 'deviceId', 'deviceName'];
const LEGACY_SECRET_KEYS = ['sshOrganizer.syncToken', 'sshOrganizer.encryptionPassphrase'];

const DOWNLOAD = 'Download cloud';
const UPLOAD = 'Upload local';
const PUBLISH = 'Publish';

const MAX_INTERVAL_SECONDS = 86400;

/**
 * @typedef {object} SyncHost what the engine needs from the rest of the extension
 * @property {() => string} sshConfigFile
 * @property {() => object} localSnapshot the current, validated local snapshot
 * @property {(snapshot: object) => Promise<void>} replaceLocal apply a downloaded snapshot (backs up first)
 * @property {(text: string, kind: string) => void} reportStatus
 * @property {(message: string, ...choices: string[]) => Promise<string | undefined>} confirm modal question
 * @property {(seconds: number) => Promise<void>} saveInterval
 */

/**
 * @param {import('vscode').ExtensionContext} context
 * @param {SyncHost} host
 */
function createSyncEngine(context, host) {
    const { globalState, secrets } = context;

    function currentProvider() {
        const provider = globalState.get(STATE_KEYS.provider, 'local');
        return PROVIDER_IDS.includes(provider) ? provider : 'local';
    }

    function currentConfig() {
        return globalState.get(STATE_KEYS.config, {});
    }

    /** Only the Settings Sync provider's encrypted snapshot is shared through VS Code Settings Sync. */
    function registerSettingsSyncKey(provider) {
        globalState.setKeysForSync?.(provider === 'vscode' ? [SETTINGS_SYNC_KEY] : []);
    }

    function createAdapter(provider, config, credential) {
        return createStorageAdapter(provider, config, credential, { globalState, sshConfigFile: host.sshConfigFile() });
    }

    async function readRemoteSnapshot(adapter, masterKey) {
        const remote = await adapter.read();
        const snapshot = remote.data ? validateSnapshot(await decryptSnapshot(remote.data, masterKey)) : null;
        return { remote, snapshot };
    }

    /** Remove settings and secrets of the discontinued custom backend. Local organizer data is untouched. */
    async function removeLegacySettings() {
        if (!PROVIDER_IDS.includes(globalState.get(STATE_KEYS.provider, 'local'))) await disable();
        for (const key of LEGACY_STATE_KEYS) {
            if (globalState.get(key) !== undefined) await globalState.update(key, undefined);
        }
        for (const key of LEGACY_SECRET_KEYS) {
            if (await secrets.get(key) !== undefined) await secrets.delete(key);
        }
    }

    /**
     * Validate settings from the settings page and check that the storage location can be
     * read and, if it holds a snapshot, decrypted with the master key. Nothing is saved.
     *
     * Blank credential fields keep the stored values, but only when the provider and its
     * settings are unchanged, so a stored secret is never sent to a different location.
     */
    async function verify(input) {
        const provider = input?.provider;
        if (!PROVIDER_IDS.includes(provider)) throw new Error('Invalid storage provider');
        const config = normalizeProviderConfig(provider, input);
        if (provider === 'local') return { provider, config };

        const sameLocation = currentProvider() === provider && hashSnapshot(config) === hashSnapshot(currentConfig());
        const credential = input.secret || (sameLocation ? await secrets.get(SECRET_KEYS.credential) : '');
        const masterKey = input.passphrase || (sameLocation ? await secrets.get(SECRET_KEYS.masterKey) : '');

        if (!masterKey || typeof masterKey !== 'string') throw new Error('Enter an encryption passphrase');
        if (PROVIDERS_WITH_CREDENTIALS.includes(provider) && (!credential || typeof credential !== 'string')) {
            throw new Error('Enter storage credentials');
        }
        if (credential === masterKey) throw new Error('Use a different encryption passphrase from your storage credential');
        if (!Number.isInteger(input.interval) || input.interval < 0 || input.interval > MAX_INTERVAL_SECONDS) {
            throw new Error('Invalid sync interval');
        }

        await readRemoteSnapshot(createAdapter(provider, config, credential), masterKey);
        return { provider, config, credential, masterKey, sameLocation };
    }

    /** Verify and then store the provider settings and secrets. */
    async function configure(input) {
        const { provider, config, credential, masterKey, sameLocation } = await verify(input);
        if (provider === 'local') {
            await disable();
            return;
        }
        // A new location or a new master key starts with a fresh baseline (first sync asks).
        const previousMasterKey = await secrets.get(SECRET_KEYS.masterKey);
        if (!sameLocation || previousMasterKey !== masterKey) await globalState.update(STATE_KEYS.baseline, undefined);
        await secrets.store(SECRET_KEYS.credential, credential || '');
        await secrets.store(SECRET_KEYS.masterKey, masterKey);
        await globalState.update(STATE_KEYS.config, config);
        await globalState.update(STATE_KEYS.provider, provider);
        registerSettingsSyncKey(provider);
        await host.saveInterval(input.interval);
    }

    /** Switch to local-only mode and delete stored credentials. Local data is kept. */
    async function disable() {
        registerSettingsSyncKey('local');
        await globalState.update(STATE_KEYS.provider, 'local');
        await globalState.update(STATE_KEYS.baseline, undefined);
        await globalState.update(STATE_KEYS.config, undefined);
        await secrets.delete(SECRET_KEYS.credential);
        await secrets.delete(SECRET_KEYS.masterKey);
    }

    function successMessage(provider, withTime) {
        if (provider === 'vscode') return 'Snapshot ready in VS Code; delivery managed by Settings Sync';
        return withTime ? 'Synced ' + new Date().toLocaleTimeString() : 'Synced';
    }

    /**
     * Synchronize once.
     * @param {boolean} manual true when the user asked for it (Sync Now); only manual runs
     *   ask questions or publish through providers without conditional writes.
     */
    async function synchronize(manual) {
        const provider = currentProvider();
        if (provider === 'local') return;

        const masterKey = await secrets.get(SECRET_KEYS.masterKey);
        if (!masterKey) throw new Error('Configure encryption passphrase');
        const adapter = createAdapter(provider, currentConfig(), await secrets.get(SECRET_KEYS.credential));

        const local = host.localSnapshot();
        const localHash = hashSnapshot(local);
        const assertLocalUnchanged = () => {
            if (hashSnapshot(host.localSnapshot()) !== localHash) throw new Error('Local configuration changed; retry sync');
        };
        const baseline = globalState.get(STATE_KEYS.baseline);
        const { remote, snapshot: remoteSnapshot } = await readRemoteSnapshot(adapter, masterKey);
        assertLocalUnchanged();

        if (remoteSnapshot && hashSnapshot(remoteSnapshot) === localHash) {
            await globalState.update(STATE_KEYS.baseline, { hash: localHash, version: remote.version });
            host.reportStatus(successMessage(provider, false), 'success');
            return;
        }
        if (baseline?.version && !remote.data) throw new Error('Remote snapshot missing; reconfigure to initialize a new location');

        const localChanged = !baseline || localHash !== baseline.hash;
        const remoteChanged = !baseline || remote.version !== baseline.version;
        const conflict = Boolean(baseline) && localChanged && remoteChanged;

        let choice;
        if (!baseline || conflict) {
            host.reportStatus(
                baseline ? 'Local and remote configurations both changed' : 'Initial synchronization needs confirmation',
                baseline ? 'conflict' : 'pending',
            );
            if (!manual) return;
            choice = remoteSnapshot
                ? await host.confirm('Choose which encrypted configuration to keep. Your local copy is backed up before downloading.', DOWNLOAD, UPLOAD)
                : await host.confirm('Initialize this storage location with your current encrypted configuration?', UPLOAD);
        } else if (remoteChanged) {
            choice = DOWNLOAD;
        } else if (localChanged) {
            choice = UPLOAD;
        } else {
            host.reportStatus('Synced', 'success');
            return;
        }

        if (!choice) {
            host.reportStatus('Sync cancelled', conflict ? 'conflict' : 'pending');
            return;
        }
        assertLocalUnchanged();

        if (choice === UPLOAD) {
            const uploaded = await upload({ adapter, manual, local, localHash, remote, remoteSnapshot, masterKey, assertLocalUnchanged });
            if (!uploaded) return;
        } else {
            if (!remoteSnapshot) throw new Error('Remote snapshot missing');
            await host.replaceLocal(remoteSnapshot);
            await globalState.update(STATE_KEYS.baseline, { hash: hashSnapshot(host.localSnapshot()), version: remote.version });
        }
        host.reportStatus(successMessage(provider, true), 'success');
    }

    /** @returns {Promise<boolean>} false when publishing was postponed or cancelled */
    async function upload({ adapter, manual, local, localHash, remote, remoteSnapshot, masterKey, assertLocalUnchanged }) {
        // Without conditional writes, never overwrite storage in the background.
        if (!adapter.conditional && !manual) {
            host.reportStatus('Local changes ready — click Sync now to publish', 'pending');
            return false;
        }
        if (!adapter.conditional && remoteSnapshot) {
            const answer = await host.confirm(
                'This provider does not offer atomic conflict protection. Ensure other computers have finished syncing before publishing.',
                PUBLISH,
            );
            if (answer !== PUBLISH) {
                host.reportStatus('Sync cancelled', 'pending');
                return false;
            }
        }
        // Keep the previous remote ciphertext locally so it can be recovered.
        if (remote.data) await globalState.update(STATE_KEYS.remoteBackup, remote.data);
        const encrypted = await encryptSnapshot(local, masterKey);
        assertLocalUnchanged();
        const result = await adapter.write(encrypted, remote);
        await globalState.update(STATE_KEYS.baseline, { hash: localHash, version: result.version });
        return true;
    }

    /** Hash of the snapshot at the last successful synchronization, if any. */
    function baselineHash() {
        return globalState.get(STATE_KEYS.baseline)?.hash;
    }

    registerSettingsSyncKey(currentProvider());

    return { currentProvider, currentConfig, baselineHash, verify, configure, disable, synchronize, removeLegacySettings };
}

module.exports = { createSyncEngine, STATE_KEYS, SECRET_KEYS };
