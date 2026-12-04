'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { encryptSnapshot, decryptSnapshot, ENCRYPTED_FORMAT } = require('../src/sync/encryption');

const masterKey = 'independent-test-passphrase';
const snapshot = {
    groups: [{ id: 'dev', name: 'Development', parent: null, color: '#4ade80' }],
    hosts: { example: { group: 'dev', favorite: true, folders: ['/srv/site'] } },
    targets: { example: { hostname: 'example.org', user: 'developer', port: 22 } },
};

test('round trip with random salt and nonce; ciphertext reveals nothing', async () => {
    const first = await encryptSnapshot(snapshot, masterKey);
    const second = await encryptSnapshot(snapshot, masterKey);
    assert.equal(first.format, ENCRYPTED_FORMAT);
    assert.notEqual(first.salt, second.salt);
    assert.notEqual(first.iv, second.iv);
    assert.notEqual(first.ciphertext, second.ciphertext);
    assert.ok(!JSON.stringify(first).includes('example.org'));
    assert.deepEqual(await decryptSnapshot(first, masterKey), snapshot);
    assert.deepEqual(await decryptSnapshot(await encryptSnapshot(snapshot, 'x'), 'x'), snapshot);
});

test('wrong master key and every kind of tampering are rejected', async () => {
    const sealed = await encryptSnapshot(snapshot, masterKey);
    await assert.rejects(decryptSnapshot(sealed, 'wrong-passphrase-123'), /Cannot decrypt/);

    const flipFirstByte = (field) => {
        const bytes = Buffer.from(sealed[field], 'base64');
        bytes[0] ^= 1;
        return { ...sealed, [field]: bytes.toString('base64') };
    };
    for (const field of ['tag', 'ciphertext', 'iv', 'salt']) {
        await assert.rejects(decryptSnapshot(flipFirstByte(field), masterKey), /Cannot decrypt/, field);
    }

    await assert.rejects(decryptSnapshot({ ...sealed, salt: 'bad' }, masterKey), /Invalid encrypted/);
    await assert.rejects(decryptSnapshot({ ...sealed, tag: sealed.tag.slice(0, 8) }, masterKey), /Invalid encrypted/);
    await assert.rejects(decryptSnapshot({ ...sealed, ciphertext: '' }, masterKey), /Invalid encrypted/);
    // Non-canonical base64 (unused padding bits set) is refused.
    const nonCanonicalIv = sealed.iv.slice(0, -1) + (sealed.iv.endsWith('A') ? 'B' : 'A');
    if (Buffer.from(nonCanonicalIv, 'base64').toString('base64') !== nonCanonicalIv) {
        await assert.rejects(decryptSnapshot({ ...sealed, iv: nonCanonicalIv }, masterKey), /Invalid encrypted|Cannot decrypt/);
    }
    await assert.rejects(decryptSnapshot({ ...sealed, format: 'other' }, masterKey), /Unsupported encrypted format/);
    await assert.rejects(decryptSnapshot(null, masterKey), /Unsupported encrypted format/);
});

test('empty master keys and oversized snapshots are refused', async () => {
    await assert.rejects(encryptSnapshot(snapshot, ''), /must not be empty/);
    await assert.rejects(encryptSnapshot({ big: 'x'.repeat(1024 * 1024) }, masterKey), /exceeds 1 MB/);
});

test('format stays compatible with snapshots written by Private SSH Organizer 0.4.x', async () => {
    // Re-implements the documented format independently: scrypt(N=2^15,r=8,p=1) + AES-256-GCM
    // with the original additional authenticated data.
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(masterKey, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from('private-ssh-organizer:snapshot:v1'));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(snapshot)), cipher.final()]);
    const legacy = {
        format: 'ssh-organizer-e2ee-v1',
        salt: salt.toString('base64'),
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
    };
    assert.deepEqual(await decryptSnapshot(legacy, masterKey), snapshot);
});
