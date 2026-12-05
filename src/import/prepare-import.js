'use strict';
// Turns sessions parsed from other tools into validated hosts to add.
const { isValidHostAlias, normalizeConnectionTarget } = require('../ssh/hosts');

const MAX_ALIAS_LENGTH = 64;

/** A readable, valid SSH alias for a session name, e.g. "Web Server (Acme)" -> "Web-Server-Acme". */
function aliasFromName(name, hostname) {
    const cleaned = String(name || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // "é" -> "e"
        .replace(/[^a-zA-Z0-9_.@-]+/g, '-')
        .replace(/-{2,}/g, '-')
        .replace(/^[-.]+|[-.]+$/g, '')
        .slice(0, MAX_ALIAS_LENGTH);
    if (isValidHostAlias(cleaned)) return cleaned;
    const fromHost = String(hostname || '').replace(/[^a-zA-Z0-9_.-]+/g, '-').replace(/^[-.]+/, '').slice(0, MAX_ALIAS_LENGTH);
    return isValidHostAlias(fromHost) ? fromHost : 'imported-host';
}

const sameTarget = (a, b) => a.hostname.toLowerCase() === String(b?.hostname || '').toLowerCase()
    && (a.user || '') === (b?.user || '') && (a.port || 22) === (b?.port || 22);

/**
 * @param {{ name: string, hostname: string, user?: string, port?: number, groupPath: string[] }[]} sessions
 * @param {string[]} existingAliases aliases that exist already (never overwritten)
 * @param {Record<string, object>} existingTargets connection details of existing hosts
 * @returns {{ hosts: { alias: string, name: string, target: object, groupPath: string[] }[], invalid: number, existing: number }}
 */
function prepareImport(sessions, existingAliases, existingTargets) {
    const taken = new Set(existingAliases.map((alias) => alias.toLowerCase()));
    const knownTargets = Object.values(existingTargets);
    const hosts = [];
    let invalid = 0;
    let existing = 0;

    for (const session of sessions) {
        let target;
        try {
            target = normalizeConnectionTarget({
                hostname: session.hostname,
                ...(session.user ? { user: session.user } : {}),
                ...(session.port ? { port: session.port } : {}),
            });
        } catch {
            invalid++;
            continue;
        }
        if (knownTargets.some((known) => sameTarget(target, known)) || hosts.some((host) => sameTarget(target, host.target))) {
            existing++;
            continue;
        }
        const base = aliasFromName(session.name, session.hostname);
        let alias = base;
        for (let suffix = 2; taken.has(alias.toLowerCase()); suffix++) alias = base + '-' + suffix;
        taken.add(alias.toLowerCase());
        hosts.push({ alias, name: session.name, target, groupPath: session.groupPath || [] });
    }
    return { hosts, invalid, existing };
}

module.exports = { prepareImport, aliasFromName };
