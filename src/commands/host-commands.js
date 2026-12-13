'use strict';
// Creating, editing, duplicating and deleting SSH hosts.
// These are the only commands that modify the user's SSH configuration. They never write
// passwords or keys, and no directive other than Host, HostName, User, Port, IdentityFile
// (the path of a key file) and ProxyJump. The last two stay local and are never synchronized.
const fs = require('fs');
const grouping = require('../organization/grouping');
const { validateSnapshot } = require('../organization/snapshot');
const { isValidHostAlias, normalizeHostOptions } = require('../ssh/hosts');
const { addHostBlocks, findStandaloneHostBlock, changeHostBlock, disableHostBlock, enableHostBlock, removeDisabledHostBlock } = require('../ssh/config-writer');
const { isPlainObject, trimmedString } = require('../utils/validation');
const { registerCommand, executeCommand, confirmModal } = require('./command-helpers');

const SYNC_RUNNING = 'Sync is running; retry after it finishes';

/**
 * @param {import('../app').OrganizerApp} app
 */
function createHostService(app) {
    /** Re-read the SSH configuration, redraw, and schedule synchronization. */
    function afterSshConfigChange() {
        app.reloadSshConfig();
        app.sync.schedule();
    }

    /**
     * Add a new Host block to the SSH configuration and organize it.
     * @param {{ alias: string, hostname: string, user?: string, port: number, group?: string | null, folder?: string,
     *   identityFile?: string, proxyJump?: string }} value
     */
    async function createHost(value) {
        if (!isPlainObject(value)) throw new Error('Enter SSH connection details');
        const alias = trimmedString(value.alias);
        const hostname = trimmedString(value.hostname);
        const user = trimmedString(value.user);
        const folder = trimmedString(value.folder);
        const group = value.group || null;

        if (!isValidHostAlias(alias) || alias.length > 255) {
            throw new Error('Enter a valid unique SSH alias (letters, numbers, dots, underscores or hyphens)');
        }
        // `%` would be interpreted as an OpenSSH token such as %h.
        if (!hostname || hostname.includes('%')) throw new Error('Enter a literal hostname or IP address');

        const organizer = app.store.readOrganizer();
        if (group !== null && !organizer.groups.some((candidate) => candidate.id === group)) throw new Error('Unknown group');

        const options = normalizeHostOptions(value);
        const metadata = { group, ...(folder ? { folders: [folder] } : {}), added: Date.now() };
        const target = { hostname, ...(user ? { user } : {}), port: value.port };
        const validated = validateSnapshot({ groups: organizer.groups, hosts: { [alias]: metadata }, targets: { [alias]: target } });

        app.sshConfig.reload();
        if (app.allHosts().some((existing) => existing.toLowerCase() === alias.toLowerCase())) {
            throw new Error('An SSH connection with this alias already exists');
        }
        const configFile = app.sshConfig.configFile();
        if (fs.existsSync(configFile) && app.sshConfig.warnings.length) {
            throw new Error('Resolve SSH configuration read warnings before adding a host: ' + app.sshConfig.warnings.join('; '));
        }

        addHostBlocks(configFile, validated.targets, app.sshConfig.aliases, { [alias]: options });
        await app.store.updateOrganizer((current) => {
            current.hosts[alias] = validated.hosts[alias];
        });
        afterSshConfigChange();
    }

    /**
     * Change HostName, User and Port of an existing standalone Host block. The key file and
     * jump host are only rewritten when they differ from what the configuration has now, so
     * untouched fields never change (for example a block with several IdentityFile lines).
     */
    async function editHost(node, value) {
        app.sync.assertIdle(SYNC_RUNNING);
        const alias = node?.host;
        app.sshConfig.reload();
        if (!alias || !app.hasHost(alias)) throw new Error('Host no longer exists');
        if (app.sshConfig.isDisabled(alias)) throw new Error('This host is disabled. Enable it before editing it.');
        const user = trimmedString(value?.user);
        const target = { hostname: trimmedString(value?.hostname), ...(user ? { user } : {}), port: value?.port };
        const requested = normalizeHostOptions(value);
        if (!app.sshConfig.hasAlias(alias)) {
            // A host that only arrived through sync: saving the form adds it to this computer's
            // SSH configuration with the entered values.
            const hostname = target.hostname;
            if (!hostname || hostname.includes('%')) throw new Error('Enter a literal hostname or IP address');
            const validated = validateSnapshot({ groups: [], hosts: {}, targets: { [alias]: target } }).targets;
            const configFile = app.sshConfig.configFile();
            if (fs.existsSync(configFile) && app.sshConfig.warnings.length) {
                throw new Error('Resolve SSH configuration read warnings before adding a host: ' + app.sshConfig.warnings.join('; '));
            }
            addHostBlocks(configFile, validated, app.sshConfig.aliases, { [alias]: requested });
            await app.store.forgetRemoteTarget(alias);
            afterSshConfigChange();
            return;
        }
        const current = app.sshConfig.options[alias] || {};
        const changes = {};
        for (const key of ['identityFile', 'proxyJump']) {
            if (typeof value?.[key] === 'string' && (requested[key] || undefined) !== (current[key] || undefined)) {
                changes[key] = requested[key] || null;
            }
        }
        changeHostBlock(app.sshConfig.configFile(), alias, target, changes);
        // The local SSH configuration is now the source of truth for this host.
        await app.store.forgetRemoteTarget(alias);
        afterSshConfigChange();
    }

    /** Create a new host from an existing one, copying its organizer metadata except the label. */
    async function duplicateHost(node, value) {
        app.sync.assertIdle(SYNC_RUNNING);
        const sourceAlias = node?.host;
        if (!sourceAlias || !app.hasHost(sourceAlias)) throw new Error('Host no longer exists');
        const source = { ...(app.store.readOrganizer().hosts[sourceAlias] || {}) };

        await createHost({ ...value, group: source.group || null, folder: '' });

        const alias = trimmedString(value.alias);
        delete source.label;
        delete source.order;
        source.added = Date.now();
        await app.updateOrganizer((organizer) => {
            organizer.hosts[alias] = { ...JSON.parse(JSON.stringify(source)), group: source.group || null };
        });
    }

    /**
     * Delete hosts' SSH entries (where they have one) and organizer metadata, after one
     * confirmation for all of them.
     * @param {string[]} requestedAliases
     */
    async function deleteHosts(requestedAliases) {
        const aliases = [...new Set(requestedAliases)].filter((alias) => app.hasHost(alias));
        if (!aliases.length) return;
        app.sync.assertIdle(SYNC_RUNNING);

        app.sshConfig.reload();
        const configFile = app.sshConfig.configFile();
        const definedLocally = new Map(aliases.map((alias) => [alias, app.sshConfig.hasAlias(alias)]));
        const disabledLocally = aliases.filter((alias) => app.sshConfig.isDisabled(alias));
        // Refuse ambiguous configurations before asking the user anything.
        for (const [alias, local] of definedLocally) {
            if (local) findStandaloneHostBlock(configFile, alias);
        }

        const single = aliases.length === 1;
        const names = single ? aliases[0] : aliases.slice(0, 5).join(', ') + (aliases.length > 5 ? ', …' : '');
        const confirmed = await confirmModal(
            app.vscode,
            (single ? 'Delete SSH host ' + names + '? This removes its local SSH entry and organizer metadata. '
                : 'Delete ' + aliases.length + ' SSH hosts (' + names + ')? This removes their local SSH entries and organizer metadata. ')
                + 'Other computers retain their independently configured SSH entries. Remote files and SSH keys are not deleted.',
            single ? 'Delete host' : 'Delete hosts',
        );
        if (!confirmed) return;
        app.sync.assertIdle(SYNC_RUNNING);

        app.sshConfig.reload();
        for (const [alias, local] of definedLocally) {
            if (app.sshConfig.hasAlias(alias) !== local) throw new Error('SSH configuration changed; retry');
        }
        for (const [alias, local] of definedLocally) {
            if (local) changeHostBlock(configFile, alias, null);
        }
        for (const alias of disabledLocally) {
            if (app.sshConfig.isDisabled(alias)) removeDisabledHostBlock(configFile, alias);
        }

        const { dissolve } = app.store.readDragSettings();
        await app.store.updateOrganizer((organizer) => {
            for (const alias of aliases) grouping.forgetHost(organizer, alias, dissolve);
        });
        for (const alias of aliases) await app.store.forgetRemoteTarget(alias);
        afterSshConfigChange();
        app.vscode.window.showInformationMessage(single ? 'Deleted SSH host ' + names : 'Deleted ' + aliases.length + ' SSH hosts');
    }

    /** Delete one host, after confirmation. */
    async function deleteHost(node) {
        if (node?.host) await deleteHosts([node.host]);
    }

    /**
     * Disable hosts (comment out their Host blocks, so ssh and Remote - SSH no longer see
     * them) or enable them again. Hosts already in the requested state are skipped.
     * @returns {Promise<number>} the number of hosts changed
     */
    async function setHostsDisabled(aliases, disable) {
        app.sync.assertIdle(SYNC_RUNNING);
        app.sshConfig.reload();
        const configFile = app.sshConfig.configFile();
        const pending = [...new Set(aliases)].filter((alias) => (disable ? app.sshConfig.hasAlias(alias) : app.sshConfig.isDisabled(alias)));
        if (!pending.length) {
            if (disable && aliases.some((alias) => !app.sshConfig.hasAlias(alias) && !app.sshConfig.isDisabled(alias))) {
                throw new Error('Only hosts in this computer\'s SSH configuration can be disabled');
            }
            return 0;
        }
        if (disable && pending.length > 1 && !await confirmModal(app.vscode,
            'Disable ' + pending.length + ' hosts? Their Host blocks are commented out, so ssh and Remote - SSH no longer see them. '
            + 'Enable them again at any time; the file is backed up first.', 'Disable hosts')) return 0;
        // Check every block before changing the first one.
        for (const alias of pending) {
            if (disable) findStandaloneHostBlock(configFile, alias);
        }
        const failures = [];
        for (const alias of pending) {
            try {
                if (disable) disableHostBlock(configFile, alias);
                else enableHostBlock(configFile, alias);
            } catch (error) {
                failures.push(alias + ': ' + error.message);
            }
        }
        afterSshConfigChange();
        if (failures.length) throw new Error(failures.join('; '));
        return pending.length;
    }

    /** The hosts a row stands for: the host itself, or every host in a group. */
    function hostsOfNode(node) {
        if (node?.type === 'host') return [node.host];
        if (node?.type === 'group') return grouping.hostsInGroup(app.store.readOrganizer(), node.id, app.allHosts());
        return [];
    }

    return { createHost, editHost, duplicateHost, deleteHost, deleteHosts, setHostsDisabled, hostsOfNode };
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {ReturnType<typeof createHostService>} hosts
 * @param {import('../webviews/sidebar/sidebar-view').SidebarViewProvider} sidebar
 */
function registerHostCommands(vscode, context, hosts, sidebar) {
    registerCommand(vscode, context, 'deleteHost', (node) => hosts.deleteHost(node));
    registerCommand(vscode, context, 'disableHost', async (node) => {
        const changed = await hosts.setHostsDisabled(hosts.hostsOfNode(node), true);
        if (changed) vscode.window.setStatusBarMessage('$(circle-slash) Disabled ' + (changed === 1 ? 'the host' : changed + ' hosts'), 3000);
    });
    registerCommand(vscode, context, 'enableHost', async (node) => {
        const changed = await hosts.setHostsDisabled(hosts.hostsOfNode(node), false);
        if (changed) vscode.window.setStatusBarMessage('$(check) Enabled ' + (changed === 1 ? 'the host' : changed + ' hosts'), 3000);
    });
    registerCommand(vscode, context, 'newHost', async () => {
        await executeCommand(vscode, 'focus');
        sidebar.showNewHostForm();
    });
}

module.exports = { createHostService, registerHostCommands };
