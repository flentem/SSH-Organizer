'use strict';
// Builds the real Webview documents for Chromium from the same templates the extension
// uses. Only the VS Code bridge (acquireVsCodeApi) is simulated.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { renderTemplate, WEBVIEWS_ROOT } = require('../../src/webviews/shared/webview-html');

// The bridge reuses the document nonce so the real Content Security Policy stays active.
const bridgeScript = (nonce) => `<script nonce="${nonce}">
window.messages = [];
window.acquireVsCodeApi = () => ({
    getState: () => ({ expanded: [] }),
    setState() {},
    postMessage(message) { window.messages.push(message); },
});
</script>`;

function renderForBrowser(templatePath) {
    const html = renderTemplate(templatePath, {
        cspSource: 'file:',
        assetUri: (relativePath) => pathToFileURL(path.join(WEBVIEWS_ROOT, relativePath)).href,
    });
    const nonce = /script-src 'nonce-([^']+)'/.exec(html)[1];
    return html.replace('<script nonce=', bridgeScript(nonce) + '\n<script nonce=');
}

/** Write the document to a temporary file so its file:// scripts and styles may load. */
async function openPage(page, templatePath) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-organizer-webview-'));
    const file = path.join(directory, 'index.html');
    fs.writeFileSync(file, renderForBrowser(templatePath));
    try {
        await page.goto(pathToFileURL(file).href);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

const openSidebar = (page) => openPage(page, 'sidebar/sidebar.html');
const openSettings = (page) => openPage(page, 'settings/settings.html');

module.exports = { openPage, openSidebar, openSettings };
