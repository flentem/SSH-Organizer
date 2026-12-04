'use strict';
// Storage provider registry: configuration validation and adapter construction.
//
// Every adapter implements the same small interface:
//   read():  Promise<StoredEntry>            the current encrypted document, or { data: null }
//   write(text, current): Promise<void>      store serialized ciphertext
//   conditional: boolean                     true if the service itself rejects concurrent writes
//
// `createStorageAdapter` wraps each adapter with the checks every provider needs.
const path = require('path');
const { parseHttpsUrl } = require('./https');
const { serializeEncryptedDocument, sha256Hex } = require('./document');
const { createSettingsSyncAdapter } = require('./vscode-settings-sync');
const { createFolderAdapter } = require('./folder');
const { createWebDavAdapter } = require('./webdav');
const { createS3Adapter } = require('./s3');
const { createGistAdapter } = require('./gist');
const { createSftpAdapter } = require('./sftp');
const { hasControlCharacters } = require('../../utils/validation');

const PROVIDER_IDS = Object.freeze(['local', 'vscode', 'folder', 'webdav', 'gist', 'sftp', 's3']);

/** Providers that need a credential in SecretStorage besides the master key. */
const PROVIDERS_WITH_CREDENTIALS = Object.freeze(['webdav', 'gist', 's3']);

function requireText(value, description) {
    if (typeof value !== 'string' || !value.trim() || value.length > 4096 || hasControlCharacters(value)) {
        throw new Error('Enter ' + description);
    }
    return value.trim();
}

const normalizers = {
    local: () => ({}),
    vscode: () => ({}),

    folder(input) {
        const folder = requireText(input.folder, 'an absolute folder path');
        if (!path.isAbsolute(folder)) throw new Error('Use an absolute folder path');
        return { folder: path.normalize(folder) };
    },

    webdav(input) {
        const url = parseHttpsUrl(requireText(input.url, 'the full WebDAV file URL')).href;
        const username = requireText(input.username, 'a username');
        // HTTP Basic authentication cannot represent a colon in the user name.
        if (username.includes(':')) throw new Error('The WebDAV username must not contain a colon');
        return { url, username };
    },

    gist(input) {
        const gistId = requireText(input.gistId, 'an existing secret gist ID');
        if (!/^[a-f0-9]{5,64}$/i.test(gistId)) throw new Error('Invalid gist ID');
        return { gistId };
    },

    sftp(input) {
        const host = requireText(input.host, 'an SSH alias');
        const remotePath = requireText(input.remotePath, 'an absolute remote file path');
        // Restrictive on purpose: these values are placed in sftp arguments and batch commands.
        const valid = /^[a-zA-Z0-9_.][a-zA-Z0-9_.-]*$/.test(host)
            && /^\/[a-zA-Z0-9_./-]+$/.test(remotePath)
            && !remotePath.split('/').includes('..')
            && !remotePath.endsWith('/');
        if (!valid) throw new Error('Use a simple SSH alias and absolute file path (letters, numbers, / . _ -)');
        return { host, remotePath };
    },

    s3(input) {
        const endpoint = parseHttpsUrl(requireText(input.endpoint, 'an S3 endpoint'));
        if (endpoint.pathname !== '/') throw new Error('Use the S3 service root endpoint');
        const bucket = requireText(input.bucket, 'a bucket');
        const region = requireText(input.region, 'a region');
        const object = requireText(input.object, 'an object key');
        const access = requireText(input.access, 'an access key ID');
        const valid = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
            && /^[a-z0-9-]+$/.test(region)
            && !object.startsWith('/')
            && object.split('/').every((segment) => segment && segment !== '.' && segment !== '..')
            && /^[a-zA-Z0-9]+$/.test(access);
        if (!valid) throw new Error('Invalid S3 bucket, region, object key or access key');
        return { endpoint: endpoint.href, bucket, region, object, access };
    },
};

/**
 * Validate the non-secret settings of a provider and return only the fields it uses.
 * @param {string} provider
 * @param {object} input raw values from the settings form
 */
function normalizeProviderConfig(provider, input) {
    const normalize = Object.hasOwn(normalizers, provider) ? normalizers[provider] : null;
    if (!normalize) throw new Error('Unknown synchronization provider');
    return normalize(input || {});
}

function createRawAdapter(provider, config, secret, context) {
    switch (provider) {
        case 'vscode': return createSettingsSyncAdapter(context);
        case 'folder': return createFolderAdapter(config);
        case 'webdav': return createWebDavAdapter(config, secret);
        case 's3': return createS3Adapter(config, secret);
        case 'gist': return createGistAdapter(config, secret);
        case 'sftp': return createSftpAdapter(config, context.sshConfigFile);
        default: throw new Error('Unsupported storage provider');
    }
}

/**
 * Create a storage adapter whose `write` refuses plaintext and refuses to overwrite a
 * remote document that changed since it was read (`expected.version`).
 *
 * For providers without conditional writes this re-read narrows, but cannot close,
 * the window in which two computers could overwrite each other.
 *
 * @param {string} provider
 * @param {object} config result of `normalizeProviderConfig`
 * @param {string | undefined} secret storage credential from SecretStorage
 * @param {{ globalState?: import('vscode').Memento, sshConfigFile?: string }} context
 */
function createStorageAdapter(provider, config, secret, context = {}) {
    const adapter = createRawAdapter(provider, config, secret, context);
    return {
        conditional: adapter.conditional,
        read: () => adapter.read(),
        async write(document, expected) {
            const text = serializeEncryptedDocument(document);
            const current = await adapter.read();
            if (current.version !== expected.version) throw new Error('Remote changed; retry synchronization');
            await adapter.write(text, current);
            return { data: document, version: sha256Hex(text) };
        },
    };
}

module.exports = { PROVIDER_IDS, PROVIDERS_WITH_CREDENTIALS, normalizeProviderConfig, createStorageAdapter };
