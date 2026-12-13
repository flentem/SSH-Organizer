'use strict';
// Optional reachability check (off by default): does each host's SSH port accept a TCP
// connection? No data is sent and nobody logs in. Hosts behind a jump host are skipped,
// because they cannot be reached directly.
const net = require('net');

const INTERVAL_MS = 60 * 1000;
const TIMEOUT_MS = 3000;
const CONCURRENCY = 8;

/**
 * Resolves 'up' when a TCP connection to host:port opens, otherwise 'down'.
 * With `withTime`, resolves `{ status, ms }` instead, `ms` being how long the answer took.
 */
function probe(connect, host, port, timeoutMs, withTime = false) {
    const started = Date.now();
    return new Promise((resolve) => {
        let settled = false;
        const finish = (status, socket) => {
            if (settled) return;
            settled = true;
            socket?.destroy();
            resolve(withTime ? { status, ms: Date.now() - started } : status);
        };
        let socket;
        try {
            socket = connect({ host, port, timeout: timeoutMs });
        } catch {
            finish('down');
            return;
        }
        socket.once('connect', () => finish('up', socket));
        socket.once('timeout', () => finish('down', socket));
        socket.once('error', () => finish('down', socket));
    });
}

/**
 * @param {import('./app').OrganizerApp} app
 * @param {{ connect?: typeof net.connect, intervalMs?: number, timeoutMs?: number }} [options]
 */
function createReachabilityChecker(app, { connect = net.connect, intervalMs = INTERVAL_MS, timeoutMs = TIMEOUT_MS } = {}) {
    /** alias -> { status: 'up' | 'down', ms, at } */
    let statuses = new Map();
    let timer;
    let running = null;
    let disposed = false;

    const enabled = () => app.store.readPreferences().checkReachability === true;

    /** The hosts to check: those with a connection target and no jump host. */
    function candidates() {
        const catalog = app.catalog();
        return catalog.aliases.flatMap((alias) => {
            if (catalog.localOptions?.[alias]?.proxyJump || catalog.disabledAliases?.has(alias)) return [];
            const target = catalog.localTargets[alias] || catalog.remoteTargets[alias];
            // Without a HostName, OpenSSH connects to the alias itself.
            if (!target && !catalog.localAliases.has(alias)) return [];
            return [{ alias, host: target?.hostname || alias, port: target?.port || 22 }];
        });
    }

    /** Check every host once; repeated calls while a check runs share it. */
    function checkNow() {
        if (running) return running;
        running = (async () => {
            const queue = candidates();
            const results = new Map();
            const worker = async () => {
                while (queue.length && !disposed) {
                    const { alias, host, port } = queue.shift();
                    const { status, ms } = await probe(connect, host, port, timeoutMs, true);
                    results.set(alias, { status, ms, at: Date.now() });
                }
            };
            await Promise.all(Array.from({ length: CONCURRENCY }, worker));
            if (disposed || !enabled()) return;
            statuses = results;
            // The answer times change on every check, so the list is redrawn every time.
            app.notifyChanged();
        })().finally(() => {
            running = null;
        });
        return running;
    }

    /** Start or stop periodic checks to match the preference. */
    function update() {
        if (disposed) return;
        if (enabled() && !timer) {
            timer = setInterval(() => checkNow().catch(() => {}), intervalMs);
            checkNow().catch(() => {});
        } else if (!enabled() && timer) {
            clearInterval(timer);
            timer = undefined;
            statuses = new Map();
            app.notifyChanged();
        }
    }

    return {
        checkNow,
        update,
        /** 'up' | 'down' | undefined (not checked or check disabled). */
        statusOf: (alias) => (enabled() ? statuses.get(alias)?.status : undefined),
        /** `{ status, ms, at }` of the last check, or undefined. */
        detailOf: (alias) => (enabled() ? statuses.get(alias) : undefined),
        /** True while the check is switched on. */
        isEnabled: enabled,
        dispose() {
            disposed = true;
            clearInterval(timer);
        },
    };
}

module.exports = { createReachabilityChecker, probe };
