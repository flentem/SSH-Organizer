'use strict';
// Earlier builds of SSH Organizer used different extension IDs. VS Code treats them as
// separate extensions, so an old one can stay installed next to this one. Both then add
// their items to the same context menus and register the same commands, so the user is
// asked to move their data and uninstall the old version.
const { publisher, name } = require('../package.json');

const LEGACY_EXTENSION_IDS = ['local-private.private-ssh-organizer', 'local-private.ssh-organizer'];

/**
 * @param {typeof import('vscode')} vscode
 * @returns {string[]} ids of old versions that are installed
 */
function findLegacyExtensions(vscode) {
    const ownId = (publisher + '.' + name).toLowerCase();
    return (vscode.extensions.all || [])
        .map((extension) => extension.id)
        .filter((id) => LEGACY_EXTENSION_IDS.includes(id.toLowerCase()) && id.toLowerCase() !== ownId);
}

/** Show a warning when an old version of SSH Organizer is installed next to this one. */
async function warnAboutLegacyExtensions(vscode) {
    const legacy = findLegacyExtensions(vscode);
    if (!legacy.length) return;
    const choice = await vscode.window.showWarningMessage(
        'An older version of SSH Organizer is still installed (' + legacy.join(', ') + '). It shows every menu item twice '
            + 'and uses the same commands as this version. Move your data first (sync with the same storage and master key, '
            + 'or Export Configuration in the old version), then uninstall it.',
        'Show Old Version',
    );
    if (choice) await vscode.commands.executeCommand('workbench.extensions.action.showExtensionsWithIds', legacy);
}

module.exports = { findLegacyExtensions, warnAboutLegacyExtensions, LEGACY_EXTENSION_IDS };
