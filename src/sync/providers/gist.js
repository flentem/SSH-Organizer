'use strict';
// GitHub Gist provider: stores the encrypted snapshot as one file of an existing secret gist.
// The Gist API offers no conditional updates, so publishing always requires Sync Now.
const { httpsRequest, expectStatus } = require('./https');
const { SNAPSHOT_FILE_NAME, parseStoredDocument } = require('./document');

/**
 * @param {{ gistId: string }} config
 * @param {string} token GitHub token with the `gist` scope, from SecretStorage
 */
function createGistAdapter(config, token) {
    const url = new URL('https://api.github.com/gists/' + config.gistId);
    const headers = {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
    };

    return {
        conditional: false,
        async read() {
            const response = expectStatus(await httpsRequest(url, 'GET', headers), [200]);
            let gist;
            try {
                gist = JSON.parse(response.body);
            } catch {
                throw new Error('Unexpected response from the GitHub Gist API');
            }
            if (gist.public !== false) throw new Error('Use a secret (unlisted) gist, not a public gist');
            const file = gist.files?.[SNAPSHOT_FILE_NAME];
            if (!file) return parseStoredDocument(null);
            if (file.truncated) throw new Error('Gist snapshot truncated; use another provider for large configurations');
            return parseStoredDocument(file.content);
        },
        async write(text) {
            const body = JSON.stringify({ files: { [SNAPSHOT_FILE_NAME]: { content: text } } });
            expectStatus(await httpsRequest(url, 'PATCH', { ...headers, 'Content-Type': 'application/json' }, body), [200]);
        },
    };
}

module.exports = { createGistAdapter };
