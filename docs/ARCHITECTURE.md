# Architecture

SSH Organizer is a VS Code extension written in plain JavaScript (CommonJS), with no runtime dependencies and no build step. It runs as a **UI extension** (`extensionKind: ["ui"]`), so it always runs on the local computer, even inside a Remote - SSH window. It can therefore read and write the local SSH configuration.

## Overview

```
Sidebar Webview ──┐                                   ┌─ organization/store.js ──► VS Code globalState
                  ├─► commands/* ─► OrganizerApp ─────┼─ ssh/ssh-config-service ─► ~/.ssh/config
Settings Webview ─┘     (app.js)                      └─ sync/controller.js
                                                           └─ sync/engine.js
                                                                └─ sync/providers/* ─► storage you chose
```

- **`src/extension.js`** activates the extension. It creates the `OrganizerApp`, registers the commands and the two Webviews, and starts synchronization.
- **`src/app.js` (`OrganizerApp`)** is the shared state of one VS Code window:
  - the store;
  - the SSH configuration service;
  - the search text;
  - the sync controller.

  Every change goes through `updateOrganizer`, which saves, refreshes the Webviews and schedules a synchronization.
- **`src/commands/`** contains the command handlers. Webview actions are routed to the same handlers, so the sidebar, the context menu and the Command Palette behave the same way.
- **`src/organization/`** contains the pure logic:
  - grouping, folders and colors;
  - snapshot validation (an allow-list);
  - building the sidebar rows, the filter chips and the group counts (`tree.js`), which the Home page reuses;
  - host icons chosen from names (`host-icons.js`) and providers recognized from addresses, without lookups (`providers.js`).

  `store.js` is the only module that touches `globalState`.
- **`src/ssh/`** reads the SSH configuration, including `Include` files, and makes minimal, backed-up edits to it.
  - Disabling a host prefixes each line of its Host block with `#ssh-organizer-disabled `; enabling removes the prefix, restoring the block exactly. `config-reader.js` reads disabled hosts back for the sidebar.
  - `connection-test.js` holds the steps of **Test connection**. It takes every dependency (running programs, DNS, sockets, files) as a parameter, so its tests run without a network.
- **`src/sync/`** contains:
  - encryption (`encryption.js`);
  - the provider-independent sync engine (`engine.js`), whose comment documents the baseline model;
  - the controller that runs one synchronization at a time and keeps the status (`controller.js`);
  - one adapter per storage provider (`providers/`).
- **`src/webviews/`** holds each Webview's HTML template, stylesheet and scripts, plus the extension-side class that renders it and validates its messages: the sidebar, the settings tab, the Home page (`home/`), the Test connection page (`test-connection/`) and What's New (`whats-new/`). `shared/page.css` styles the full-size pages.

## Webviews

- **Rendering.**
  - Templates are rendered by `webviews/shared/webview-html.js`.
  - It replaces `{{nonce}}`, `{{cspSource}}` and `{{asset:path}}`. Asset URIs come from `asWebviewUri`, and resources may only be loaded from `src/webviews`.
  - The Content Security Policy is `default-src 'none'; style-src <webview>; script-src 'nonce-…'`.
- **Scripts** are classic scripts that share a namespace on `window`:
  - `WebviewDom` holds the DOM helpers;
  - `SshOrganizerSidebar` holds the sidebar modules.
- **Messages.** The Webviews never receive secrets. Every message they send is validated on the extension side:
  - The sidebar may only act on rows that exist, and only with the actions allowed for that row type (`row-actions.js`).
  - The settings tab may only run actions from a fixed list.
  - The Home page may only run a fixed list of actions, on aliases that exist.
  - The Test connection page may only apply a fix that the step it names offered.
- **Native context menus** use the `webview/context` menu with the `webviewId`, `webviewSection` and `sshOrganizerKind` context keys. A row also supports a custom in-Webview menu.
- **Keyboard shortcuts** of the host list are handled in the sidebar script. Keys VS Code would take for itself (`Ctrl+Shift+D` opens Run and Debug) are contributed as keybindings with `when: focusedView == 'sshOrganizer'` instead; they run `sshOrganizer.listShortcut`, which forwards the action to the sidebar.

## Data flow of a change

1. The user drops a host on a group in the sidebar. The sidebar script posts `{ type: 'move', host, destinationGroup }`.
2. `SidebarViewProvider` resolves the row IDs against the current rows and rejects anything unknown.
3. `moveHostByDrag` (extension.js) calls `app.updateOrganizer`, which:
   - reads the latest organizer from `globalState`, so that changes from other windows are kept;
   - applies the change and saves it;
   - re-renders the Webviews;
   - schedules a synchronization.
4. The sync controller debounces, then calls the engine. The engine compares the local hash and the remote version against the saved baseline (see the table in `engine.js`).

## Compatibility

Existing installations depend on the following identifiers. **Do not change them** without a migration.

- **Extension ID** `FlentemBV.ssh-organizer` (`publisher` + `name` in `package.json`).
  - `globalState`, SecretStorage and the Settings Sync key are stored per extension ID.
  - A new ID would therefore install as a separate extension, without the user's data, credentials or upgrade path.
  - Its predecessor, Private SSH Organizer 0.4.4, used `local-private.private-ssh-organizer`. Its users migrate through sync or export/import (see the 0.1.0 entry in CHANGELOG.md).
  - The display name can be changed freely.
- **`globalState` keys:**
  - `organizer`, `syncTargets`, `uiPreferences`, `dragSettings`;
  - `syncBackup`, `authorityMigrationBackup`;
  - `storageProvider`, `storageConfig`, `storageBase`, `storageRemoteBackup`;
  - `sshOrganizer.encryptedSnapshot.v1`, which is synchronized by VS Code Settings Sync.
- **SecretStorage keys:** `sshOrganizer.providerSecret` and `sshOrganizer.providerPass`.
- **Encrypted document format:**
  - format `ssh-organizer-e2ee-v1`;
  - additional authenticated data (AAD) `private-ssh-organizer:snapshot:v1`;
  - scrypt N=32768, r=8, p=1;
  - AES-256-GCM.

  The remote file or object is named `ssh-organizer.enc.json`. The AAD string keeps the old product name on purpose: changing it would make every existing snapshot undecryptable, and it lets users of the old extension ID migrate by downloading their synchronized snapshot.
- **Legacy cleanup.** The settings of the discontinued custom server backend are removed on startup and must not be reintroduced:
  - `globalState` keys `syncURL`, `syncBase`, `deviceId` and `deviceName`;
  - secrets `sshOrganizer.syncToken` and `sshOrganizer.encryptionPassphrase`.

## Multiple windows

Each VS Code window runs its own extension host, and they all share `globalState`. To avoid lost updates:
- the store re-reads `globalState` before every change;
- each window keeps its own sync timer;
- conditional providers detect concurrent uploads;
- the other providers only publish after the user confirms.
