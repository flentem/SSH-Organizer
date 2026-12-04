'use strict';
// Shared helpers for the optional browser tests.
// They load the real Webview HTML, CSS and scripts into Chromium with a
// simulated VS Code bridge. Install a browser with `npx playwright install chromium`
// or point CHROMIUM at an existing Chromium/Chrome executable.
const path = require('path');

function loadPlaywright() {
    for (const name of ['playwright', 'playwright-core']) {
        try {
            return require(name);
        } catch {
            // Try the next package name.
        }
    }
    return null;
}

const playwright = loadPlaywright();
const skipReason = playwright ? false : 'Playwright is not installed (npm install, then npx playwright install chromium)';

async function launchBrowser() {
    const options = { args: ['--no-sandbox'] };
    if (process.env.CHROMIUM) options.executablePath = process.env.CHROMIUM;
    return playwright.chromium.launch(options);
}

/** Dispatch a host-to-Webview message inside the page. */
function emit(page, message) {
    return page.evaluate((data) => window.dispatchEvent(new MessageEvent('message', { data })), message);
}

/** Apply a small dark VS Code theme so contrast-dependent assertions are realistic. */
function applyTheme(page, colors) {
    return page.evaluate((entries) => {
        for (const [name, value] of Object.entries(entries)) {
            document.documentElement.style.setProperty('--vscode-' + name, value);
        }
    }, colors);
}

const repositoryRoot = path.resolve(__dirname, '..', '..');

module.exports = { playwright, skipReason, launchBrowser, emit, applyTheme, repositoryRoot };
