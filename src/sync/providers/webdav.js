'use strict';
// WebDAV provider: stores the encrypted snapshot as a single file using HTTP Basic authentication.
const { parseHttpsUrl } = require('./https');
const { createHttpObjectStoreAdapter } = require('./http-object-store');

/**
 * @param {{ url: string, username: string }} config
 * @param {string} password from SecretStorage
 */
function createWebDavAdapter(config, password) {
    const authorization = 'Basic ' + Buffer.from(config.username + ':' + password).toString('base64');
    return createHttpObjectStoreAdapter(parseHttpsUrl(config.url), (method, body, headers) => ({
        Authorization: authorization,
        ...headers,
    }));
}

module.exports = { createWebDavAdapter };
