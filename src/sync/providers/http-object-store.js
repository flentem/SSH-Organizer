'use strict';
// Shared read/write logic for storage that supports HTTP conditional requests
// (WebDAV and S3-compatible object storage).
//
// Writes use `If-Match: <etag>` when replacing and `If-None-Match: *` when creating,
// so the server rejects an upload if another computer changed the document in between.
// This protection only works if the service honours these headers.
const { httpsRequest, expectStatus } = require('./https');
const { parseStoredDocument } = require('./document');

const STRONG_ETAG = /^"[^"\r\n]+"$/;

/**
 * @param {URL} url
 * @param {(method: string, body?: string, headers?: object) => object} buildHeaders
 *   returns the full request headers, including authentication
 */
function createHttpObjectStoreAdapter(url, buildHeaders) {
    const send = (method, body, headers = {}) => httpsRequest(url, method, buildHeaders(method, body, headers), body);

    return {
        conditional: true,
        async read() {
            const response = await send('GET');
            if (response.status === 404) return parseStoredDocument(null);
            expectStatus(response, [200]);
            return parseStoredDocument(response.body, response.headers.etag);
        },
        async write(text, current) {
            const replacing = Boolean(current.data);
            if (replacing && !STRONG_ETAG.test(current.etag || '')) {
                throw new Error('Storage server must return a strong ETag for safe writes');
            }
            const condition = replacing ? { 'if-match': current.etag } : { 'if-none-match': '*' };
            const response = await send('PUT', text, { 'content-type': 'application/json', ...condition });
            expectStatus(response, [200, 201, 204]);
        },
    };
}

module.exports = { createHttpObjectStoreAdapter };
