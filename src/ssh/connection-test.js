'use strict';
// "Test connection…": the steps ssh takes to log in, checked one by one, so a host that will
// not connect says which step fails and how to fix it.
//
// Only read-only checks run: `ssh -G` (what ssh would use), a DNS lookup, one TCP connection
// to the SSH port, file permissions of the key, `ssh-add -l`, `ssh-keygen -F` (is the server
// known?) and one login attempt with BatchMode, which never asks for a password and never
// accepts an unknown host key. Nothing is changed unless the user presses a fix button.
//
// Every dependency (running programs, DNS, sockets, files) is passed in, so the logic can be
// tested without a network.
const fs = require('fs');
const os = require('os');
const path = require('path');

/** Step ids, in the order they run. */
const STEP_TITLES = Object.freeze({
    config: 'Read the SSH configuration',
    resolve: 'Find the server',
    port: 'Reach the SSH port',
    key: 'Check the key file',
    agent: 'Check the SSH agent',
    hostKey: 'Check the server\'s identity',
    login: 'Log in with a key',
});

/**
 * Fix buttons a step can offer:
 *   editHost, setUpKey, makePrivate (chmod 600), addToAgent (ssh-add in a terminal),
 *   identitiesOnly (IdentitiesOnly yes), forgetHostKey (ssh-keygen -R), connectTerminal.
 */
const FIX_LABELS = Object.freeze({
    editHost: 'Edit Host',
    setUpKey: 'Set Up SSH Key…',
    makePrivate: 'Make the Key Private',
    addToAgent: 'Add Key to Agent',
    identitiesOnly: 'Use Only This Host\'s Key',
    forgetHostKey: 'Forget the Old Host Key…',
    connectTerminal: 'Connect in Terminal',
});

/** Parse `ssh -G` output: lower-case keys; identityfile can repeat. */
function parseSshG(output) {
    const config = { identityfile: [] };
    for (const line of output.split(/\r?\n/)) {
        const match = /^(\S+)\s+(.*)$/.exec(line.trim());
        if (!match) continue;
        const key = match[1].toLowerCase();
        if (key === 'identityfile') config.identityfile.push(match[2]);
        else if (!(key in config)) config[key] = match[2];
    }
    return config;
}

const expandHome = (file) => file.replace(/^~(?=$|[\\/])/, os.homedir());

/** True for a literal IPv4 or IPv6 address. */
const isIpAddress = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');

/** Does a private key file have a passphrase? undefined when it cannot be told. */
function keyHasPassphrase(contents) {
    if (/Proc-Type:\s*4,ENCRYPTED|BEGIN ENCRYPTED PRIVATE KEY/.test(contents)) return true;
    const body = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]*?)-----END OPENSSH PRIVATE KEY-----/.exec(contents)?.[1];
    if (!body) return /BEGIN (RSA|EC|DSA)? ?PRIVATE KEY/.test(contents) ? false : undefined;
    const data = Buffer.from(body.replace(/\s+/g, ''), 'base64');
    const magic = 'openssh-key-v1\0';
    if (data.subarray(0, magic.length).toString('latin1') !== magic) return undefined;
    const length = data.readUInt32BE(magic.length);
    const cipher = data.subarray(magic.length + 4, magic.length + 4 + length).toString('latin1');
    return cipher !== 'none';
}

/**
 * Explain the result of the login attempt.
 * @returns {{ status: string, detail: string, fixes: string[] }}
 */
function explainLogin(result, facts) {
    const output = (result.stderr || '') + '\n' + (result.stdout || '');
    if (result.code === 0) return { status: 'ok', detail: 'Logged in with a key, without a password.', fixes: [] };
    if (result.timedOut) return { status: 'fail', detail: 'The login did not finish in time.', fixes: ['connectTerminal'] };
    if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(output)) {
        return {
            status: 'fail',
            detail: 'The server\'s identity changed since the last connection. That happens after a reinstall, '
                + 'but it can also mean someone intercepts the connection. Only forget the old key if you know why it changed.',
            fixes: ['forgetHostKey'],
        };
    }
    if (/Host key verification failed|No .* host key is known/i.test(output)) {
        return { status: 'fail', detail: 'The server is not known yet. Connect once in a terminal and confirm its fingerprint.', fixes: ['connectTerminal'] };
    }
    if (/Too many authentication failures/i.test(output)) {
        return { status: 'fail', detail: 'ssh offered too many keys and the server stopped listening. Let this host use only its own key.', fixes: facts.identityConfigured ? ['identitiesOnly'] : ['setUpKey'] };
    }
    if (/Permission denied/i.test(output)) {
        const fixes = ['setUpKey'];
        if (facts.passphrase && !facts.agentHasKeys) fixes.push('addToAgent');
        return {
            status: 'fail',
            detail: facts.passphrase && !facts.agentHasKeys
                ? 'The server did not accept a key. The key has a passphrase and is not in the agent, so it could not be used without asking.'
                : 'The server did not accept any key. Copy your public key to the server (Set Up SSH Key… does it), or check the user name.',
            fixes,
        };
    }
    if (/Could not resolve hostname/i.test(output)) return { status: 'fail', detail: 'The server name cannot be found.', fixes: ['editHost'] };
    if (/Connection refused/i.test(output)) return { status: 'fail', detail: 'The server refused the connection.', fixes: ['editHost'] };
    if (/timed out|No route to host|Network is unreachable/i.test(output)) return { status: 'fail', detail: 'The server did not answer.', fixes: ['editHost'] };
    const lastLine = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop();
    return { status: 'fail', detail: lastLine ? 'ssh said: ' + lastLine : 'ssh ended with exit code ' + result.code + '.', fixes: ['connectTerminal'] };
}

/**
 * @typedef {object} Step
 * @property {string} id
 * @property {string} title
 * @property {'running' | 'ok' | 'warn' | 'fail' | 'skip' | 'info'} status
 * @property {string} [detail]
 * @property {string[]} [fixes]
 * @property {string} [file] the key file a fix applies to
 */

/**
 * Run every step. `onStep` is called whenever a step starts or finishes.
 * @param {object} options
 * @param {string} options.alias
 * @param {string} [options.configFile] passed to ssh with -F
 * @param {string} options.ssh the ssh program
 * @param {string} options.sshKeygen
 * @param {string} options.sshAdd
 * @param {string | undefined} options.configuredIdentityFile IdentityFile from the host's block
 * @param {(file: string, args: string[], options?: object) => Promise<{ code: number | null, stdout: string, stderr: string, timedOut?: boolean }>} options.run
 * @param {(host: string) => Promise<string>} options.lookup resolves to an address
 * @param {(host: string, port: number) => Promise<{ status: 'up' | 'down', ms: number, error?: string }>} options.probe
 * @param {{ statSync: Function, readFileSync: Function, existsSync: Function }} [options.files]
 * @param {string} [options.platform]
 * @param {(steps: Step[]) => void} [options.onStep]
 * @returns {Promise<Step[]>}
 */
async function runConnectionTest({ alias, configFile, ssh, sshKeygen, sshAdd, configuredIdentityFile, run, lookup, probe, files = fs, platform = process.platform, onStep = () => {} }) {
    const steps = Object.entries(STEP_TITLES).map(([id, title]) => ({ id, title, status: 'pending' }));
    const update = (id, changes) => {
        Object.assign(steps.find((step) => step.id === id), changes);
        onStep(steps.map((step) => ({ ...step })));
    };
    const skipRest = (from, detail) => {
        for (const step of steps.slice(steps.findIndex((candidate) => candidate.id === from))) {
            if (step.status === 'pending') Object.assign(step, { status: 'skip', detail });
        }
        onStep(steps.map((step) => ({ ...step })));
    };
    const configArgs = configFile ? ['-F', configFile] : [];

    // 1. What ssh will use.
    update('config', { status: 'running' });
    let config;
    try {
        const result = await run(ssh, [...configArgs, '-G', alias], { timeoutMs: 10000 });
        if (result.code !== 0) throw new Error(result.stderr.trim() || 'exit code ' + result.code);
        config = parseSshG(result.stdout);
    } catch (error) {
        update('config', { status: 'fail', detail: 'ssh could not read the configuration: ' + error.message, fixes: ['editHost'] });
        skipRest('resolve', 'Skipped: the configuration could not be read.');
        return steps;
    }
    const hostname = config.hostname || alias;
    const port = Number(config.port) || 22;
    const user = config.user || os.userInfo().username;
    const proxyJump = config.proxyjump && config.proxyjump !== 'none' ? config.proxyjump : '';
    const viaProxy = proxyJump || (config.proxycommand && config.proxycommand !== 'none');
    update('config', {
        status: 'ok',
        detail: user + '@' + hostname + ':' + port + (proxyJump ? ' through ' + proxyJump : '') + (config.proxycommand && config.proxycommand !== 'none' ? ' through a ProxyCommand' : ''),
    });

    // 2. DNS.
    if (viaProxy) {
        update('resolve', { status: 'skip', detail: 'The jump host connects to the server; it is not reached from this computer.' });
        update('port', { status: 'skip', detail: 'The jump host connects to the server; it is not reached from this computer.' });
    } else {
        update('resolve', { status: 'running' });
        if (isIpAddress(hostname)) {
            update('resolve', { status: 'ok', detail: hostname + ' is an IP address.' });
        } else {
            try {
                const address = await lookup(hostname);
                update('resolve', { status: 'ok', detail: hostname + ' is ' + address + '.' });
            } catch {
                update('resolve', { status: 'fail', detail: hostname + ' cannot be found. Check the name, or whether you need a VPN.', fixes: ['editHost'] });
                skipRest('port', 'Skipped: the server cannot be found.');
                return steps;
            }
        }
        // 3. TCP connection to the SSH port.
        update('port', { status: 'running' });
        const reached = await probe(hostname, port);
        if (reached.status === 'up') {
            update('port', { status: 'ok', detail: 'Port ' + port + ' answered in ' + reached.ms + ' ms.' });
        } else {
            const refused = /ECONNREFUSED/.test(reached.error || '');
            update('port', {
                status: 'fail',
                detail: refused
                    ? 'Nothing listens on port ' + port + '. Is the port right, and is the SSH server running?'
                    : 'No answer on port ' + port + '. A firewall, a VPN that is off, or a wrong port can cause this.',
                fixes: ['editHost'],
            });
            skipRest('key', 'Skipped: the server cannot be reached.');
            return steps;
        }
    }

    // 4. Key files: present, private, with or without passphrase.
    update('key', { status: 'running' });
    const configured = configuredIdentityFile ? expandHome(configuredIdentityFile) : undefined;
    const candidates = config.identityfile.map(expandHome);
    const existing = candidates.filter((file) => {
        try {
            return files.existsSync(file);
        } catch {
            return false;
        }
    });
    const facts = { identityConfigured: Boolean(configured), passphrase: false, agentHasKeys: false };
    let keyFile;
    if (configured && !existing.includes(configured)) {
        update('key', { status: 'fail', detail: 'The key file ' + configuredIdentityFile + ' is not on this computer. Copy it here, or set up a new key.', fixes: ['setUpKey'] });
    } else if (!existing.length) {
        update('key', { status: 'warn', detail: 'No key file on this computer. Logins can only use the SSH agent or a password.', fixes: ['setUpKey'] });
    } else {
        keyFile = configured || existing[0];
        const notes = [];
        let status = 'ok';
        const fixes = [];
        if (platform !== 'win32') {
            try {
                const mode = files.statSync(keyFile).mode & 0o777;
                if (mode & 0o077) {
                    status = 'fail';
                    notes.push('Other users can read it (permissions ' + mode.toString(8) + '), so ssh refuses to use it.');
                    fixes.push('makePrivate');
                }
            } catch {
                // Permissions cannot be read; ssh will say so itself.
            }
        }
        try {
            facts.passphrase = keyHasPassphrase(files.readFileSync(keyFile, 'utf8')) === true;
        } catch {
            facts.passphrase = false;
        }
        if (facts.passphrase) notes.push('It has a passphrase.');
        const shown = keyFile.startsWith(os.homedir()) ? '~' + keyFile.slice(os.homedir().length).split(path.sep).join('/') : keyFile;
        update('key', { status, detail: [shown + (configured ? '' : ' (a default key)') + '.', ...notes].join(' '), fixes, file: keyFile });
    }

    // 5. The agent.
    update('agent', { status: 'running' });
    try {
        const result = await run(sshAdd, ['-l'], { timeoutMs: 5000 });
        if (result.code === 0) {
            const count = result.stdout.split(/\r?\n/).filter((line) => line.trim()).length;
            facts.agentHasKeys = count > 0;
            update('agent', { status: 'ok', detail: 'The agent holds ' + (count === 1 ? '1 key' : count + ' keys') + '.' });
        } else if (result.code === 1) {
            update('agent', {
                status: facts.passphrase ? 'warn' : 'info',
                detail: 'The agent runs but holds no keys.' + (facts.passphrase ? ' Add the key so its passphrase is asked only once.' : ''),
                fixes: facts.passphrase && keyFile ? ['addToAgent'] : [],
                file: keyFile,
            });
        } else {
            update('agent', { status: 'info', detail: 'No SSH agent is running. That is fine for keys without a passphrase.' });
        }
    } catch {
        update('agent', { status: 'info', detail: 'ssh-add was not found, so the agent could not be checked.' });
    }

    // 6. Is the server known?
    update('hostKey', { status: 'running' });
    const knownName = config.hostkeyalias || (port === 22 ? hostname : '[' + hostname + ']:' + port);
    const knownHostsFile = (config.userknownhostsfile || '').split(/\s+/).filter(Boolean).map(expandHome)[0];
    let hostKnown = false;
    try {
        const result = await run(sshKeygen, ['-F', knownName, ...(knownHostsFile ? ['-f', knownHostsFile] : [])], { timeoutMs: 5000 });
        hostKnown = result.code === 0 && result.stdout.trim() !== '';
    } catch {
        hostKnown = false;
    }
    update('hostKey', hostKnown
        ? { status: 'ok', detail: 'The server is in your known_hosts file.', knownName }
        : { status: 'warn', detail: 'The server is not in your known_hosts file yet. The first connection asks you to confirm its fingerprint.', fixes: ['connectTerminal'], knownName });

    // 7. One real login, without asking anything.
    update('login', { status: 'running' });
    let login;
    try {
        const result = await run(ssh, [...configArgs, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes', '-T', alias, 'exit', '0'], { timeoutMs: 25000 });
        login = explainLogin(result, facts);
    } catch (error) {
        login = { status: 'fail', detail: error.message, fixes: [] };
    }
    // The fix for a changed host key belongs to this step but needs the name from step 6.
    update('login', { ...login, file: keyFile, knownName });
    return steps;
}

/** A plain-text report of the steps, for the clipboard. Contains no keys or passwords. */
function formatReport(alias, steps, now = new Date()) {
    const marks = { ok: '[ok]', warn: '[!!]', fail: '[FAIL]', skip: '[--]', info: '[i]', running: '[..]', pending: '[..]' };
    return ['SSH Organizer connection test for ' + alias + ' (' + now.toISOString() + ')', '',
        ...steps.map((step) => marks[step.status] + ' ' + step.title + (step.detail ? ': ' + step.detail : '')),
        ''].join('\n');
}

module.exports = { runConnectionTest, formatReport, parseSshG, keyHasPassphrase, explainLogin, STEP_TITLES, FIX_LABELS };
