'use strict';
// SFTP provider using the local OpenSSH `sftp` client.
//
// Security notes:
// - The client is started with execFile (no shell). The alias and remote path are
//   validated to a small character set, so they can neither become command-line options
//   nor break out of the batch-file commands.
// - BatchMode=yes prevents password prompts; StrictHostKeyChecking=yes refuses unknown
//   or changed host keys. Users must have key-based access and a trusted known_hosts entry.
// - Transfers go through a private temporary directory that is always removed.
const fs = require('fs/promises');
const fsSync = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { parseStoredDocument } = require('./document');
const { readSnapshotFile } = require('./folder');

const execFileAsync = promisify(execFile);
const SFTP_TIMEOUT_MS = 30000;
const LOCAL_FILE_NAME = 'snapshot';

const NOT_FOUND = /(?:File .* not found|No such file or directory)/i;
const CONNECTION_PROBLEM = /Permission denied|Connection|Could not resolve/i;

async function withTemporaryDirectory(run) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ssh-organizer-'));
    try {
        return await run(directory);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
}

/**
 * @param {{ host: string, remotePath: string }} config validated by `normalizeProviderConfig`
 * @param {string | undefined} sshConfigFile the user's SSH configuration, passed with `-F`
 */
function createSftpAdapter(config, sshConfigFile) {
    /** Run sftp batch commands inside `directory`. */
    async function runBatch(commands, directory) {
        const batchFile = path.join(directory, 'batch.txt');
        await fs.writeFile(batchFile, commands.join('\n') + '\n', { mode: 0o600 });
        const args = ['-b', batchFile, '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oConnectTimeout=10'];
        if (sshConfigFile && fsSync.existsSync(sshConfigFile)) args.push('-F', sshConfigFile);
        args.push(config.host);
        try {
            return await execFileAsync('sftp', args, { cwd: directory, timeout: SFTP_TIMEOUT_MS, maxBuffer: 65536, windowsHide: true });
        } catch (error) {
            if (error.code === 'ENOENT') throw new Error('OpenSSH sftp executable not found on PATH');
            throw new Error('SFTP operation failed: ' + String(error.stderr || error.message).slice(0, 300));
        }
    }

    return {
        // A remote rename is atomic on OpenSSH servers, but nothing prevents another
        // computer from writing between our read and our write.
        conditional: false,
        read() {
            return withTemporaryDirectory(async (directory) => {
                try {
                    await runBatch([`get ${config.remotePath} ${LOCAL_FILE_NAME}`], directory);
                } catch (error) {
                    if (NOT_FOUND.test(error.message) && !CONNECTION_PROBLEM.test(error.message)) return parseStoredDocument(null);
                    throw error;
                }
                return readSnapshotFile(path.join(directory, LOCAL_FILE_NAME));
            });
        },
        write(text) {
            return withTemporaryDirectory(async (directory) => {
                await fs.writeFile(path.join(directory, LOCAL_FILE_NAME), text, { mode: 0o600 });
                const remoteTemporary = `${config.remotePath}.${crypto.randomUUID()}.tmp`;
                try {
                    await runBatch([`put ${LOCAL_FILE_NAME} ${remoteTemporary}`, `rename ${remoteTemporary} ${config.remotePath}`], directory);
                } catch (error) {
                    // Best effort: do not leave the uploaded temporary file behind. The leading
                    // dash tells sftp to ignore a failure (for example if the upload never happened).
                    await runBatch([`-rm ${remoteTemporary}`], directory).catch(() => {});
                    throw error;
                }
            });
        },
    };
}

module.exports = { createSftpAdapter };
