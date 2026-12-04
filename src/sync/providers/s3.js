'use strict';
// S3-compatible object storage (Amazon S3, Cloudflare R2, Backblaze B2, DigitalOcean
// Spaces, MinIO, ...), signed with AWS Signature Version 4 without an SDK.
//
// Requests use path-style addressing (`https://endpoint/bucket/key`), which every listed
// service supports and which avoids TLS problems with dotted bucket names.
// Reference: https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
const crypto = require('crypto');
const { createHttpObjectStoreAdapter } = require('./http-object-store');
const { sha256Hex } = require('./document');

const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest();

/** RFC 3986 encoding as required by SigV4 (encodeURIComponent leaves !'()* unescaped). */
function encodeUriSegment(segment) {
    return encodeURIComponent(segment).replace(/[!'()*]/g, (character) => '%' + character.charCodeAt(0).toString(16).toUpperCase());
}

/** Build the object URL from the service endpoint, bucket and object key. */
function objectUrl(config) {
    const key = config.object.split('/').map(encodeUriSegment).join('/');
    return new URL('/' + config.bucket + '/' + key, config.endpoint);
}

/**
 * Compute SigV4 headers for a request without a query string.
 *
 * @param {{ region: string, access: string }} config
 * @param {string} secretAccessKey
 * @param {string} method
 * @param {URL} url its pathname must already be URI-encoded
 * @param {string | undefined} body
 * @param {Record<string, string>} [extraHeaders] lower-case header names to sign as well
 * @param {Date} [date]
 * @returns {Record<string, string>} all headers to send, including Authorization
 */
function signRequest(config, secretAccessKey, method, url, body, extraHeaders = {}, date = new Date()) {
    const timestamp = date.toISOString().replace(/[:-]|\.\d{3}/g, ''); // 20250101T000000Z
    const day = timestamp.slice(0, 8);
    const scope = `${day}/${config.region}/s3/aws4_request`;
    const payloadHash = sha256Hex(body ?? '');

    const headers = { host: url.host, 'x-amz-date': timestamp, 'x-amz-content-sha256': payloadHash, ...extraHeaders };
    const headerNames = Object.keys(headers).sort();
    const signedHeaders = headerNames.join(';');
    const canonicalHeaders = headerNames
        .map((name) => name + ':' + String(headers[name]).trim().replace(/\s+/g, ' ') + '\n')
        .join('');

    const canonicalRequest = [method, url.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const stringToSign = ['AWS4-HMAC-SHA256', timestamp, scope, sha256Hex(canonicalRequest)].join('\n');

    const signingKey = hmac(hmac(hmac(hmac('AWS4' + secretAccessKey, day), config.region), 's3'), 'aws4_request');
    const signature = hmac(signingKey, stringToSign).toString('hex');

    return {
        ...headers,
        Authorization: `AWS4-HMAC-SHA256 Credential=${config.access}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
}

/**
 * @param {{ endpoint: string, region: string, bucket: string, object: string, access: string }} config
 * @param {string} secretAccessKey from SecretStorage
 */
function createS3Adapter(config, secretAccessKey) {
    const url = objectUrl(config);
    return createHttpObjectStoreAdapter(url, (method, body, headers) => signRequest(config, secretAccessKey, method, url, body, headers));
}

module.exports = { createS3Adapter, signRequest, objectUrl };
