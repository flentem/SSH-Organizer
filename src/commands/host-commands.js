'use strict';
// Creating, editing, duplicating and deleting SSH hosts.
// These are the only commands that modify the user's SSH configuration. They never write
// passwords, keys or any directive other than Host, HostName, User and Port.
const fs = require('fs');
const grouping = require('../organization/grouping');
const { validateSnapshot } = require('../organization/snapshot');
const { isValidHostAlias } = require('../ssh/hosts');
const { addHostBlocks, findStandaloneHostBlock, changeHostBlock } = require('../ssh/config-writer');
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
     * @param {{ alias: string, hostname: string, user?: string, port: number, group?: string | null, folder?: string }} value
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

        const metadata = { group, ...(folder ? { folders: [folder] } : {}) };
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

        addHostBlocks(configFile, validated.targets, app.sshConfig.aliases);
        await app.store.updateOrganizer((current) => {
            current.hosts[alias] = validated.hosts[alias];
        });
        afterSshConfigChange();
    }

    /** Change HostName, User and Port of an existing standalone Host block. */
    async function editHost(node, value) {
        app.sync.assertIdle(SYNC_RUNNING);
        const alias = node?.host;
        if (!alias || !app.sshConfig.hasAlias(alias)) throw new Error('Import the host locally before editing');
        const user = trimmedString(value?.user);
        const target = { hostname: trimmedString(value?.hostname), ...(user ? { user } : {}), port: value?.port };
        changeHostBlock(app.sshConfig.configFile(), alias, target);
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
        await app.updateOrganizer((organizer) => {
            organizer.hosts[alias] = { ...JSON.parse(JSON.stringify(source)), group: source.group || null };
        });
    }

    /** Delete a host's SSH entry (if it has one) and its organizer metadata, after confirmation. */
    async function deleteHost(node) {
        const alias = node?.host;
        if (!alias || !app.hasHost(alias)) return;
        app.sync.assertIdle(SYNC_RUNNING);

        app.sshConfig.reload();
        const definedLocally = app.sshConfig.hasAlias(alias);
        const configFile = app.sshConfig.configFile();
        // Refuse ambiguous configurations before asking the user anything.
        if (definedLocally) findStandaloneHostBlock(configFile, alias);

        const confirmed = await confirmModal(
            app.vscode,
            'Delete SSH host ' + alias + '? This removes its local SSH entry and organizer metadata. '
                + 'Other computers retain their independently configured SSH entries. Remote files and SSH keys are not deleted.',
            'Delete host',
        );
        if (!confirmed) return;
        app.sync.assertIdle(SYNC_RUNNING);

        app.sshConfig.reload();
        if (app.sshConfig.hasAlias(alias) !== definedLocally) throw new Error('SSH configuration changed; retry');
        if (definedLocally) changeHostBlock(configFile, alias, null);

        const { dissolve } = app.store.readDragSettings();
        await app.store.updateOrganizer((organizer) => grouping.forgetHost(organizer, alias, dissolve));
        await app.store.forgetRemoteTarget(alias);
        afterSshConfigChange();
        app.vscode.window.showInformationMessage('Deleted SSH host ' + alias);
    }

    return { createHost, editHost, duplicateHost, deleteHost };
}

/**
 * @param {typeof import('vscode')} vscode
 * @param {import('vscode').ExtensionContext} context
 * @param {ReturnType<typeof createHostService>} hosts
 * @param {import('../webviews/sidebar/sidebar-view').SidebarViewProvider} sidebar
 */
function registerHostCommands(vscode, context, hosts, sidebar) {
    registerCommand(vscode, context, 'deleteHost', (node) => hosts.deleteHost(node));
    registerCommand(vscode, context, 'newHost', async () => {
        await executeCommand(vscode, 'focus');
        sidebar.showNewHostForm();
    });
}

module.exports = { createHostService, registerHostCommands };
