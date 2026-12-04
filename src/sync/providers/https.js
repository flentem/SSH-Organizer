'use strict';
// Minimal HTTPS client for storage providers.
// - HTTPS only, with Node's default certificate validation (never disabled).
// - Redirects are not followed, so credentials are never forwarded to another host.
// - Every request has a total timeout and a response size limit.
const https = require('https');
const { MAX_DOCUMENT_BYTES } = require('./document');

const REQUEST_TIMEOUT_MS = 20000;
/** Responses may wrap the document (e.g. GitHub's JSON), so allow some headroom. */
const MAX_RESPONSE_BYTES = MAX_DOCUMENT_BYTES * 2;
const USER_AGENT = 'SSH-Organizer';

/**
 * Validate a user-supplied storage URL.
 * @param {string} value
 * @returns {URL}
 */
function parseHttpsUrl(value) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
        throw new Error('Use an HTTPS URL without embedded credentials, query or fragment');
    }
    return url;
}

/**
 * @param {URL} url
 * @param {string} method
 * @param {Record<string, string>} [headers]
 * @param {string} [body]
 * @returns {Promise<{ status: number, headers: object, body: string }>}
 */
function httpsRequest(url, method, headers = {}, body = undefined) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error, response) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (error) reject(error);
            else resolve(response);
        };

        const requestHeaders = { 'User-Agent': USER_AGENT, ...headers };
        if (body !== undefined) requestHeaders['Content-Length'] = Buffer.byteLength(body);

        const request = https.request(url, { method, headers: requestHeaders }, (response) => {
            const chunks = [];
            let size = 0;
            let complete = false;
            response.on('data', (chunk) => {
                size += chunk.length;
                if (size > MAX_RESPONSE_BYTES) request.destroy(new Error('Storage response too large'));
                else chunks.push(chunk);
            });
            response.on('error', (error) => finish(error));
            response.on('end', () => {
                complete = true;
                finish(null, { status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') });
            });
            // A connection that closes mid-response would otherwise leave the promise pending.
            response.on('close', () => {
                if (!complete) finish(new Error('Storage connection closed before the response completed'));
            });
        });

        const timer = setTimeout(() => request.destroy(new Error('Storage request timed out')), REQUEST_TIMEOUT_MS);
        request.on('error', (error) => finish(error));
        request.end(body);
    });
}

/** Throw a readable error unless the response status is one of `expected`. */
function expectStatus(response, expected) {
    if (expected.includes(response.status)) return response;
    const conflict = response.status === 409 || response.status === 412;
    throw new Error('Storage HTTP ' + response.status + (conflict ? ' — remote changed; retry' : ''));
}

module.exports = { httpsRequest, expectStatus, parseHttpsUrl };
