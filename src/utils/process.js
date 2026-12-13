'use strict';
// Running the OpenSSH tools (ssh, ssh-keygen, ssh-add) without a shell.
const childProcess = require('child_process');
const path = require('path');

const MAX_OUTPUT_BYTES = 1024 * 1024;

/**
 * Run a program with arguments (never through a shell) and collect its output.
 * Resolves for every exit code; rejects only when the program cannot be started.
 * @param {string} file
 * @param {string[]} args
 * @param {{ timeoutMs?: number, env?: object }} [options]
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string, timedOut: boolean }>}
 */
function runProcess(file, args, { timeoutMs = 20000, env } = {}) {
    return new Promise((resolve, reject) => {
        childProcess.execFile(file, args, {
            timeout: timeoutMs,
            maxBuffer: MAX_OUTPUT_BYTES,
            windowsHide: true,
            env: env ? { ...process.env, ...env } : process.env,
        }, (error, stdout, stderr) => {
            if (error && (error.code === 'ENOENT' || error.code === 'EACCES')) {
                reject(new Error('Cannot start ' + file + ': ' + error.code));
                return;
            }
            const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;
            resolve({ code, stdout: String(stdout || ''), stderr: String(stderr || ''), timedOut: Boolean(error?.killed) });
        });
    });
}

/**
 * Another OpenSSH tool next to the configured `ssh` program: `ssh-keygen` for `ssh`,
 * `C:\Windows\System32\OpenSSH\ssh-keygen.exe` for `C:\...\ssh.exe`.
 * @param {string} sshPath
 * @param {'ssh-keygen' | 'ssh-add'} tool
 */
function sshTool(sshPath, tool) {
    if (!sshPath || sshPath === 'ssh' || !/[\\/]/.test(sshPath)) return tool;
    const extension = /\.exe$/i.test(sshPath) ? '.exe' : '';
    return path.join(path.dirname(sshPath), tool + extension);
}

module.exports = { runProcess, sshTool };
