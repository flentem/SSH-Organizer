'use strict';
// Builds Webview documents from the HTML templates next to each view.
//
// Templates may use these placeholders:
//   {{nonce}}            random value; every <script> tag must carry nonce="{{nonce}}"
//   {{cspSource}}        the Webview's resource origin, for the Content Security Policy
//   {{asset:<path>}}     URI of a file below src/webviews, e.g. {{asset:sidebar/sidebar.css}}
//
// The Content Security Policy in each template allows only stylesheets from the
// extension and scripts carrying the nonce. No inline event handlers, no eval and no
// remote resources are possible.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const WEBVIEWS_ROOT = path.resolve(__dirname, '..');

function createNonce() {
    return crypto.randomBytes(18).toString('base64');
}

/**
 * @param {string} templatePath path relative to src/webviews, e.g. `sidebar/sidebar.html`
 * @param {{ cspSource: string, assetUri: (relativePath: string) => string }} environment
 * @returns {string}
 */
function renderTemplate(templatePath, { cspSource, assetUri }) {
    const nonce = createNonce();
    const template = fs.readFileSync(path.join(WEBVIEWS_ROOT, templatePath), 'utf8');
    return template.replace(/\{\{(nonce|cspSource|asset:([^}]+))\}\}/g, (match, name, assetPath) => {
        if (name === 'nonce') return nonce;
        if (name === 'cspSource') return cspSource;
        return assetUri(assetPath);
    });
}

/**
 * Render a template for a real VS Code Webview.
 * @param {import('vscode').Webview} webview
 * @param {typeof import('vscode')} vscode
 * @param {string} templatePath
 */
function renderWebviewHtml(webview, vscode, templatePath) {
    return renderTemplate(templatePath, {
        cspSource: webview.cspSource,
        assetUri: (relativePath) => webview.asWebviewUri(vscode.Uri.file(path.join(WEBVIEWS_ROOT, relativePath))).toString(),
    });
}

/** Options shared by the sidebar view and the settings panel. */
function webviewOptions(vscode) {
    return {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.file(WEBVIEWS_ROOT)],
    };
}

module.exports = { WEBVIEWS_ROOT, renderTemplate, renderWebviewHtml, webviewOptions };
