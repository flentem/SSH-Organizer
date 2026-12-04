# Contributing to SSH Organizer

Thank you for helping. Bug reports, documentation fixes and pull requests are welcome.

## Before you start

- For larger changes, open an issue first so the approach can be discussed.
- Security problems: do **not** open a public issue. Follow [SECURITY.md](SECURITY.md).
- By contributing you agree that your contribution is licensed under the [MIT License](LICENSE) and that you follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Setup

You need Node.js 22 (see `.nvmrc`) and VS Code.

```sh
npm ci
```

The extension has no runtime dependencies and no build step: the JavaScript in `src/` runs as is. Open the folder in VS Code and press **F5** (**Run Extension**) to start an Extension Development Host.

## Build an installable package (VSIX)

```sh
./scripts/build-vsix.sh             # installs build tools, runs the tests, builds the package
./scripts/build-vsix.sh --skip-tests
```

On Windows, or step by step: `npm ci`, `npm test`, `npm run package`. This creates `ssh-organizer-<version>.vsix` in the project folder. Building needs Node.js 20 or later.

Install it with **Extensions: Install from VSIX…** in VS Code, or with `code --install-extension ssh-organizer-<version>.vsix`.

## Tests

```sh
npm test                          # unit and end-to-end tests (simulated VS Code API)
npx playwright install chromium   # once
npm run test:browser              # Webviews in Chromium
```

- `tests/*.test.js` run in plain Node.js. `tests/helpers/fake-vscode.js` provides the parts of the VS Code API the extension uses, so the real extension can be activated in tests.
- `tests/browser/` loads the real Webview HTML, CSS and scripts in Chromium with a simulated VS Code bridge. The tests are skipped when Playwright is not installed. To use an existing Chromium or Chrome, set `CHROMIUM=/path/to/browser`. Set `SCREENSHOT_DIR` to save screenshots.
- Please add or update tests with every change in behavior.

Not covered by automated tests yet: VS Code itself (Webview rendering, context menus), real Remote - SSH connections, and the real WebDAV, S3-compatible, GitHub Gist and SFTP services. So these tests do not replace manual testing in VS Code. Before a release, follow the manual checklist in [docs/RELEASING.md](docs/RELEASING.md).

## Project structure

```
src/
  extension.js         activation: wires services, commands and Webviews together
  app.js               shared state of one VS Code window
  commands/            command handlers (hosts, organization, connections, sync)
  organization/        groups, favorites, folders; storage; snapshot validation; tree rows
  ssh/                 reading and writing the SSH configuration
  sync/                encryption, sync engine, controller and storage providers
  utils/               small validation and file helpers
  webviews/
    shared/            HTML template rendering (CSP, nonces) and DOM helpers
    sidebar/           sidebar view: HTML, CSS, scripts and the extension-side provider
    settings/          settings tab: HTML, CSS, script and the extension-side panel
tests/                 Node test runner tests; browser/ holds Chromium tests
docs/                  architecture and release notes for maintainers
scripts/               build-vsix.sh: build an installable package
```

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the data flow and the compatibility rules.

## Guidelines

- **JavaScript (CommonJS).** No frontend framework and no bundler. Discuss larger technology changes, such as TypeScript, in an issue first.
- **Keep modules small and focused.** Give exported functions JSDoc comments.
- **Webviews.**
  - Each Webview's HTML, CSS and JavaScript stay in separate files.
  - Scripts carry the nonce. Do not use inline scripts, inline event handlers or `innerHTML` with data.
  - Every message from a Webview is untrusted. Validate it on the extension side.
- **Preserve compatibility with existing user data.**
  - Do not rename the `globalState` keys, the SecretStorage keys, the snapshot format or the extension ID.
  - These are listed in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#compatibility).
- **Not accepted:**
  - telemetry;
  - proprietary cloud services;
  - disabling TLS certificate validation;
  - automatic uploads for providers that cannot detect concurrent writes.
- **Never commit real infrastructure.** That includes real hostnames, IP addresses, usernames, keys or tokens, in code, tests or screenshots. Use `example.com`, `example.org` and the documentation ranges `192.0.2.0/24`, `198.51.100.0/24` and `203.0.113.0/24`.

## Pull requests

- **Branches:** development happens on `dev`. Branch off `dev`, and open pull requests against `dev`. `main` only receives tested changes merged from `dev` for a release.
- Keep pull requests focused, and describe what changed and how you tested it.
- `npm test` must pass. CI also runs on Windows and macOS, and runs the browser tests.
- Add an entry under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) for user-visible changes.
