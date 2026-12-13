# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.2] - 2026-12-13

### Fixed
- **Remembered folders:** with **Automatically remember opened remote folders** on, every folder of a remote window is saved under its host, also in a multi-root workspace and when a folder is added without a reload. Before, only the first folder was saved, when the window opened.

## [0.3.1] - 2026-12-13

### Changed
- **Connect to a host with** (Settings › General) replaces the double-click switch: double-click (the default), single click, or only Enter and the connect buttons. The sidebar and the Home page both follow it, and so do remote folders, which no longer open on a single click. A single click now only selects a Home page card. If you had turned double-click off, the new setting starts at "only Enter and the buttons".

### Fixed
- **Test connection…** on a host that only arrived through sync no longer refuses with "not in this computer's SSH configuration yet": it asks once to add the host, like connecting does.

## [0.3.0] - 2026-12-13

### Added
- **Home page:** every host one click away, favorites and recent hosts first, then each group as cards with address, provider, tags and status. Search as you type, `Enter` connects to the first result, arrow keys move between cards. It opens by itself in a window with no folder, file or connection open; a checkbox on the page (or **Settings › General**) turns that off. Also **SSH Organizer: Home** and the house button in the sidebar.
- **Host icons:** hosts get an icon from their name (database, web server, bastion, containers, storage, mail, router, monitoring, CI, Git, Raspberry Pi, home, staging, ...), each with its own color. Choose one yourself with **Icon** in the menu of a host or group (also for several selected hosts). Turn the automatic icons off in **Settings › Appearance**.
- **Server status on every icon:** with the status check on, hosts show a green, red or grey (not checked) dot, groups a yellow dot when some of their hosts are down, and their number of hosts with "· 1 down". The hover card says how long the answer took and when it was checked. The dot of a host with an open window moved to the top and is now blue.
- **Address and provider after the name:** `user@address · provider` and the host's tags (in their colors) follow each host's name; turn this off in **Settings › Appearance**. Providers (AWS, Hetzner, DigitalOcean, OVH, Google Cloud, Azure, Linode, Vultr, Contabo, Scaleway, Oracle Cloud, Tailscale, LAN) are recognized from the address without any lookup. Search finds users and providers too.
- **Filter chips:** the filter button (which replaces the tag filter) opens chips for tags, providers and top-level groups with their number of hosts. Chips in one row mean any of them, rows together all of them.
- **Set up SSH key…:** generate an ed25519 key (optionally with a passphrase) or pick one, add it to the host as `IdentityFile`, and copy the public key to the server in a terminal. Hosts whose key file is not on this computer get a warning sign.
- **Test connection…:** a checklist of the steps `ssh` takes, with fix buttons (make the key private, set up a key, add the key to the agent, use only this host's key, forget a changed host key, edit the host) and **Copy Report**.
- **Disable / Enable:** hide a host, or every host of a group, from `ssh` and Remote - SSH without deleting it. Its lines are commented out with a marker and restored exactly when enabled. Disabled hosts stay in the list, greyed out; connecting to one offers to enable it.
- **Saved commands:** `{{name}}` and `{{name:default}}` ask for a value when the command runs (the last answers are offered again; names like `password` or `token` are typed hidden and never remembered), **Run as root** runs it through sudo, and **Show the result, then close** ends the session afterwards. With several hosts selected, **Run a saved command on each…** runs one command on all of them.
- **Keyboard shortcuts in the list:** `F2`, `Ctrl+D`, `Ctrl+Shift+D`, `Delete`, `Ctrl+Enter`, `Alt+Enter`, `Shift+Enter`, `Ctrl+C` and `Ctrl+F`, shown in the menus and on the new **Settings › Shortcuts** page.
- **What's New:** after an update with new features, a page lists them once, each with a button to try it. Also **SSH Organizer: What's New** and **Settings › About**.

### Changed
- **Synced hosts work right away:** connecting to a host that came from sync, opening a terminal to it, or running its saved commands or port forwards no longer fails with "Import Missing SSH Hosts first". SSH Organizer asks once to add the host to this computer's SSH configuration, then continues. Saving the **Edit** form of such a host adds it with the values you entered, instead of refusing with "Import the host locally before editing".

## [0.2.0] - 2026-12-05

### Added
- **Menu customizer:** **Settings → Context menu** lets you hide the menu items you never use, for hosts, folders, groups and the Recent section, in both VS Code's menu and the SSH Organizer menu. The choice between the two menus moved to this page.
- **Sort hosts** by name, newest first, oldest first, or in a custom order (new sort button in the sidebar, or Settings → Appearance). In the custom order, drag a host onto the upper or lower half of another host to place it before or after it; the order is synchronized. Hosts created or imported from now on get a creation date; older hosts are sorted by their position in the SSH configuration.
- **Last connected:** the hover card shows when you last connected to a host, for example "Last connected 2 hours ago". Stored on this computer only.
- **Open windows:** hosts that have a VS Code window open get a green dot, and connecting to them switches to that window instead of opening another one (when that window has a folder open). Windows find each other through VS Code's local storage; nothing leaves your computer.
- **Drag several hosts:** dragging a host that is part of a multi-selection moves every selected host, or groups them all with the target host through the folder-plus icon.
- **Reorder groups by dragging:** drop a group on the upper or lower edge of another group to place it before or after it, on its middle to make it a subgroup, or on the empty area to move it to the top level. The order is synchronized.
- **Saved commands per host:** save one-click commands like "Restart PHP" or "Tail nginx errors" (**Saved commands** in the host's menu) and run them from **Run command** or **SSH Organizer: Run Saved Command…**. They run in a terminal over `ssh -t`, and you stay in the remote shell afterwards. Synchronized, encrypted; older versions drop them.
- **Saved port forwards per host:** for example "Database: localhost:15432 → localhost:5432" (**Port forwards** in the host's menu). **Start port forward** or **SSH Organizer: Start Port Forward…** runs `ssh -N -L` in a terminal; the local port listens on 127.0.0.1 only, and closing the terminal stops it. An **Open in Browser** button opens the forwarded port.
- **Copy as SSH config:** copy a group (with its subgroups), a host or a selection as ready-to-paste `Host` blocks, for example to share with a colleague. Jump hosts are included; your own key file paths are not.
- **Tags:** label hosts with tags such as `php8` or `client:acme`, across groups.
  - Define tags with a color on the new **Settings → Tags** page (renaming a tag renames it on every host).
  - Right-click a host and choose **Tags ›** to toggle them; this also works for several selected hosts.
  - Hosts show their tags as colored dots, and the hover card lists them.
  - The **Filter by tag** button in the sidebar shows only hosts with a tag. Type `#php8` (or `#php8 #acme`) in the search box for the same; Quick Connect matches tags too.
  - Tags and their colors are synchronized, encrypted.
- **Reachability check (optional, off by default):** turn on **Settings → General → Check whether servers are reachable** to have SSH Organizer try each server's SSH port every minute (a TCP connection, no login, no data) and mark servers that don't answer with a red dot. Hosts behind a jump host are skipped.
- **Check SSH Configuration:** finds a configuration other users can write to (which OpenSSH refuses), hosts defined twice, missing `Include` and key files, and settings under `Host *` that override the hosts below it. Problems appear in the Problems panel and in the file, and stay up to date. Also in Settings → General.
- **Recent hosts:** a Recent section under Favorites lists the hosts you connected to last. The list stays on this computer and is never synchronized. It can be cleared from its context menu or turned off in Settings → General.
- **Open in terminal:** start an `ssh` session to a host, or straight into one of its folders, in VS Code's terminal, without opening a remote window. Available in the context menu and as **SSH Organizer: Open Host in Terminal**.
- **Copy:** copy a host's hostname, SSH alias or a ready-to-use SSH command (for example `ssh -p 2222 deploy@web-01.example.com`), or a folder's path, from the context menu.
- **Quick Connect** (`Ctrl+Alt+S`, on macOS `Ctrl+Cmd+S`): a searchable list of all hosts and saved folders, with recent hosts on top. Search by name, alias, hostname, group or folder. Enter connects; buttons open a host in a new window or a terminal.
- **Multi-select:** Ctrl/Cmd+click, Shift+click, Shift+arrow keys and Ctrl/Cmd+A select several rows. The context menu then offers only the actions that work for every selected row, for example moving, coloring or deleting several hosts at once. Destructive actions ask once for the whole selection.
- **Notes and links per host:** add a note (for example the customer contact or what runs on the server) and a web link (for example its admin panel). Notes show in the host's tooltip and are searchable; **Open link** opens the link in your browser. Both are synchronized, encrypted. Computers that still run an older version ignore them and drop them when they publish, so update all your computers.
- **Key file and jump host** in the add, edit and duplicate host forms. Pick the SSH key with **Browse…**, and choose a jump host from your existing hosts. Both are written to this computer's SSH configuration only and are never synchronized. Editing a host only changes these lines when you change them.
- **Connection warnings:** mark a group as *Caution* or *Danger* (for example "Production") from its context menu. Windows connected to its hosts, including hosts in its subgroups, show a yellow or red banner at the left of the status bar. The setting is synchronized.
- **Import from other tools:** **SSH Organizer: Import Hosts from PuTTY, MobaXterm or SSH Config…** (also in Settings → Import / export) reads PuTTY sessions (from the Windows registry or a `.reg` export), MobaXterm sessions (folders become groups) and other SSH config files, such as Termius exports. You choose which hosts to add; existing hosts are skipped and only hostname, user and port are imported.
- **Getting-started walkthrough** on VS Code's Welcome page: open the sidebar, add a host, organize, Quick Connect, import and sync. It opens after installing and is available any time as **SSH Organizer: Get Started** and on the About page.

### Changed
- **A tidier context menu:** actions you use every time stay at the top; Copy, Tags and Color are submenus; editing (SSH connection, duplicate, display name, notes and link, saved commands, port forwards, remote folders) moved to an **Edit** submenu, and moving and favoriting to **Organize**. Sections are separated by lines.
- **Right-click opens VS Code's own context menu** for every row by default, so it is never cut off by the sidebar. The SSH Organizer menu (with icons and checkmarks) opens with Alt+right-click, or by default via **Settings → Appearance → Context menu**. Several selected rows always use the SSH Organizer menu.
- Hovering a row shows a hover card with its connection details, note, link and warning, instead of a plain tooltip.

### Fixed
- Connection warnings, the Recent list and the open-window dot also work in remote windows without an open folder, when SSH Organizer opened the connection.
- Submenus (Copy, colors) no longer replace the main menu when there is no room beside it; they open below or above their item instead.
- The note and warning icons no longer show through the row buttons on hover.
- **Change Icon Color** no longer appears in VS Code's menu for the Recent section.
- A warning appears when an older version of SSH Organizer (`local-private.private-ssh-organizer` or `local-private.ssh-organizer`) is installed next to this one; together they show every menu item twice.

## [0.1.1] - 2026-12-05

### Added
- Type to find: with the list selected, typing a name jumps to the matching host, group or folder, like in a file explorer. Matching rows inside collapsed groups are revealed.
- Keyboard navigation in the list: arrow keys, Home and End.
- The selected row stays highlighted.
- Setting to turn off connecting by double-click (Settings → General).
- **Visit Website** command, and the logo and website on the About page.

## [0.1.0]

First public release.

### Added
- A sidebar listing the hosts in your SSH configuration, with nested groups, favorites, colors, display names, remote folders and search.
- Drag and drop to group hosts and move them between group levels.
- Add, edit, duplicate and delete simple `Host` blocks. Input is validated and the SSH configuration is backed up before every change.
- Optional end-to-end encrypted synchronization through VS Code Settings Sync, a synced folder, WebDAV, a GitHub Gist, SFTP or S3-compatible storage.
- Local backups, and import and export as JSON.

### Coming from Private SSH Organizer

SSH Organizer is the public continuation of Private SSH Organizer 0.4.4, which was distributed privately with the extension ID `local-private.private-ssh-organizer`.

**Moving your data.** The extension ID is now `FlentemBV.ssh-organizer`, so VS Code installs SSH Organizer as a separate extension. Move your data in one of two ways:
- Point synchronization at the same storage with the same master key, then download the snapshot. Existing snapshots stay readable. This does not work with VS Code Settings Sync, whose data belongs to the old extension ID.
- Run **Export Configuration** in the old extension, then **Import Configuration** in the new one.

Afterwards, enter your storage credentials and master key again, then uninstall the old extension.

**Fixed since 0.4.4:**
- Changes made in two VS Code windows at the same time no longer overwrite each other.
- A workspace setting can no longer redirect which SSH configuration file the extension writes to. Only the user setting `remote.SSH.configFile` is used.
- Adding a host:
  - no longer inserts a redundant `Host *` line;
  - keeps the file's permissions and line endings;
  - detects concurrent edits to the SSH configuration instead of overwriting them.
- HTTPS requests no longer hang when the server drops the connection.
- SFTP uploads remove their temporary remote file when an upload fails.
- Resetting a host's organization also dissolves the automatic group it created.
- WebDAV usernames containing `:` are rejected instead of producing invalid credentials.
- Export overwrites an existing file only after confirmation, and creates it with private permissions.
- Commands that need a row in the sidebar are no longer offered in the Command Palette.

[Unreleased]: https://github.com/flentem/SSH-Organizer/compare/v0.3.2...HEAD
[0.3.2]: https://github.com/flentem/SSH-Organizer/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/flentem/SSH-Organizer/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/flentem/SSH-Organizer/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/flentem/SSH-Organizer/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/flentem/SSH-Organizer/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/flentem/SSH-Organizer/releases/tag/v0.1.0
