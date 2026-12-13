<p align="center">
  <img src="media/icon.png" width="128" alt="SSH Organizer logo">
</p>

# SSH Organizer

**Keep your SSH hosts organized in VS Code.** Sort the servers you use with [Remote - SSH](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-ssh) into groups, mark favorites, give them clear names and colors, and open your project folders in one click.

Website: **[sshorganizer.com](https://sshorganizer.com)**

SSH Organizer works with the SSH configuration you already have. Connections still go through Remote - SSH and your own SSH keys, and nothing is sent anywhere unless you turn on sync.

![Searching hosts, dragging a host into a group and changing its color in the SSH Organizer sidebar](media/demo.gif)

> **Preview:** this is an early release. Please [report problems](https://github.com/flentem/SSH-Organizer/issues) you run into.

## Features

- **Quick Connect.** Press `Ctrl+Alt+S` (macOS: `Ctrl+Cmd+S`), type a few letters of a host, group or folder, and press Enter.
- **All your hosts in one place.** Your hosts from `~/.ssh/config` appear in the sidebar automatically. Search them by name, address or folder.
- **Groups and favorites.** Put hosts into groups and subgroups, for example per customer, project or environment. Pin the ones you use most.
- **Recent hosts.** The hosts you connected to last are always one click away.
- **Home page.** Every host one click away: favorites and recent hosts first, then each group as cards with their status. It opens by itself in a window with nothing open (you can turn that off), or with **SSH Organizer: Home**.
- **See what's open.** A blue dot marks hosts that already have a VS Code window, and connecting switches to that window.
- **Open in terminal.** Need to run one command? Open an `ssh` session in VS Code's terminal instead of a full remote window, optionally straight into a project folder.
- **Saved commands.** Keep one-click commands per server (restart a service, tail a log) and run them in a terminal. Write `{{service}}` or `{{lines:100}}` to be asked for a value when it runs, run a command as root, or run it on several selected hosts at once.
- **Server status (optional).** Turn on the status check and every host gets a green or red dot; a group shows how many of its hosts are down ("5 · 1 down"), and a yellow dot when some are.
- **Icons and details at a glance.** Hosts get an icon from their name (`db-1` a database, `bastion` a shield, `nas` storage) and show `user@address · provider` and their tags after the name. Pick an icon yourself with **Icon** in the menu, for hosts and groups.
- **Provider detection.** AWS, Hetzner, DigitalOcean, OVH, Google Cloud, Azure, Linode, Vultr, Contabo, Scaleway, Oracle Cloud, Tailscale or your LAN, recognized from the address alone, without any lookup.
- **Filter chips.** The filter button shows chips for tags, providers and groups with their number of hosts. Several chips in one row mean *any of them*; rows together mean *all of them*.
- **Set up an SSH key in one step.** Generate a new key or pick one, add it to the host, and copy it to the server (you type the server's password once, in the terminal). Hosts whose key file isn't on this computer get a warning sign.
- **Test connection.** When a host won't connect, a checklist runs the steps `ssh` takes (configuration, name, port, key file, agent, server identity, login) and shows which one fails, with a button that fixes it. **Copy Report** puts the result on the clipboard.
- **Disable a host.** Hide a host or a whole group from `ssh` and Remote - SSH without deleting it. **Enable** restores the lines exactly.
- **Port forwards.** Save tunnels to a server's database or admin panel and start them with one click.
- **Copy details.** Copy a hostname, alias, folder path or a ready-to-use `ssh` command, or a whole group as SSH config to share with a colleague.
- **Find hosts by typing.** Click in the list and start typing a name, like in a file explorer: `w` jumps to the first host starting with "w", `web-0` narrows it down. Arrow keys move through the list.
- **Keyboard shortcuts.** `F2` edits, `Ctrl+D` adds to favorites, `Delete` deletes, `Ctrl+Enter` opens a new window, `Alt+Enter` a terminal. The menus show them, and **Settings › Shortcuts** lists them all.
- **Select several at once.** Ctrl/Cmd+click or Shift+click to move, color, favorite or delete several hosts in one go, or drag them all at once.
- **Sort your way.** By name, newest or oldest first, or in your own order by dragging.
- **Drag and drop.** Drag a host onto another host to create a group, onto a group to move it there, or along the guide lines to move it up or down a level. Drag groups to reorder or nest them.
- **Colored tags.** Define tags with colors in the settings, add them with a right-click, and filter the list with the tag button or `#php8` in the search box.
- **Notes and links.** Keep a note per host (customer contact, what runs there, quirks) and a link to its admin panel or website. Notes are searchable and synchronized with your other computers.
- **Production warnings.** Mark a group as *Caution* or *Danger*, and every window connected to one of its servers shows a yellow or red banner in the status bar.
- **Names and colors.** Show a friendly name instead of the SSH alias, and color-code groups, hosts and folders.
- **Project folders.** Save the folders you work in on each server, and open them straight from the sidebar.
- **Add and edit hosts.** Add a new server, or edit, duplicate or delete one, without opening your SSH config. A backup of the file is made before every change.
- **Sync between computers (optional).** Keep the same organization on your laptop and desktop, end-to-end encrypted, using storage you choose.
- **SSH config health check.** Spot broken permissions, duplicate hosts, missing key files and a misplaced `Host *` in the Problems panel.
- **Import from other tools.** Bring your sessions from PuTTY, MobaXterm or another SSH config file (for example a Termius export). MobaXterm folders become groups.
- **Backups, import and export.** Restore an earlier state, or move your setup to another computer.

## Getting started

After installing, VS Code shows a short walkthrough. You can open it again at any time with **SSH Organizer: Get Started**.

1. Make sure you can connect to your servers with Remote - SSH. SSH Organizer installs it for you if needed.
2. Click the **SSH Organizer** icon in the activity bar. Your hosts appear in the list.
3. **Double-click a host** (or select it and press Enter) to connect. **Right-click** for more options: connect in a new window, add a folder, rename, change the color, edit or delete.
4. Use the buttons at the top to add a host, create a group, sync, refresh or open the settings.
5. Anywhere in VS Code, press `Ctrl+Alt+S` (macOS: `Ctrl+Cmd+S`) for **Quick Connect**. You can change the shortcut in **Keyboard Shortcuts**.

### Adding a host

Click **Add SSH host** at the top of the sidebar and fill in a name, address, and optionally a username, port, group and folder. Under **Key file and jump host** you can also pick the SSH key to use and a jump host (bastion) to connect through. SSH Organizer adds an entry to your SSH configuration, for example:

```ssh-config
Host web-01
    HostName web-01.example.com
    User deploy
    Port 2222
    IdentityFile ~/.ssh/id_ed25519
    ProxyJump bastion
```

Existing hosts are never overwritten, and editing a host only changes the fields you changed. The key file and jump host stay in this computer's SSH configuration and are not synchronized; SSH Organizer only stores the path to your key, never the key itself. For other advanced options, edit your SSH configuration as usual: **SSH Organizer: Open SSH Configuration**.

## Keyboard shortcuts

Click the host list once, then:

| Windows / Linux | macOS | Action |
| --- | --- | --- |
| `Enter` | `↩` | Connect (in the window chosen in the settings) |
| `Ctrl+Enter` | `⌘↩` | Connect in a new window |
| `Alt+Enter` | `⌥↩` | Open in a terminal |
| `Shift+Enter` | `⇧↩` | Run a saved command |
| `Ctrl+C` | `⌘C` | Copy the SSH command |
| `F2` | `F2` | Edit the host, or rename the group |
| `Ctrl+D` | `⌘D` | Add to or remove from favorites |
| `Ctrl+Shift+D` | `⌘⇧D` | Duplicate the host |
| `Delete` | `⌘⌫` | Delete the host, folder or group (asks first) |
| `Ctrl+F` | `⌘F` | Search |
| `Ctrl+Alt+S` | `⌃⌘S` | Quick Connect, from anywhere |

With several hosts selected, the shortcuts apply to all of them where that makes sense.

## When a host won't connect

Right-click the host and choose **Test connection…**. SSH Organizer runs the steps `ssh` takes, one by one, with your own `ssh` program: what the configuration says, whether the name resolves, whether the SSH port answers, whether the key file exists and is private, what the SSH agent holds, whether the server is known, and one login attempt that never asks for a password. Each problem comes with a fix: **Make the Key Private**, **Set Up SSH Key…**, **Add Key to Agent**, **Use Only This Host's Key** (for "Too many authentication failures"), **Forget the Old Host Key…** (with a warning about what a changed server identity can mean) or **Edit Host**. Nothing changes unless you press one.

## Sync between computers

Sync is off until you turn it on. To set it up:

1. Click the gear icon in the sidebar, then open **Cloud sync**.
2. Choose where to store your data, fill in the details, and choose a **master key**.
3. Click **Test connection**, then **Save changes**.
4. Do the same on your other computers, with the same storage and the same master key.

| Storage | Good to know |
| --- | --- |
| **VS Code Settings Sync** | The easiest option if you already use Settings Sync. |
| **Synced folder** | Any folder that your cloud drive, for example OneDrive, Dropbox or Google Drive, keeps in sync. |
| **WebDAV** | For example Nextcloud. Needs a file URL, a username and a password. |
| **GitHub Gist** | A secret gist and a GitHub token with the `gist` scope. |
| **SFTP** | A file on one of your own servers, using a host you can already connect to. |
| **S3 compatible** | Amazon S3 or any S3-compatible storage, using an access key. |

**What gets synced:** your groups, favorites, names, colors and folders, plus the address, username and port of each host. Your SSH keys and passwords are **never** synced.

**Your data stays private.** Everything is encrypted on your computer with your master key before it is uploaded, so the storage service cannot read it. Keep your master key safe: without it, the synced data cannot be recovered.

**When changes are uploaded:**
- **WebDAV and S3:** changes sync automatically.
- **Other storage:** changes are uploaded when you click **Sync now**. This prevents two computers from overwriting each other.
- **Conflicts:** if something changed on both sides, SSH Organizer asks you which version to keep. It never overwrites changes on its own.

The cloud icon at the top of the sidebar shows the sync status. Hover over it for details.

| Icon | Meaning |
| --- | --- |
| Gray | Sync is off, or hasn't run yet |
| Yellow | You have changes that aren't synced yet |
| Blue | Syncing |
| Green | Everything is synced |
| Orange | Conflict: choose which version to keep |
| Red | Something went wrong: hover for details |

## Privacy

- **No tracking.** SSH Organizer collects no telemetry or usage data.
- **No accounts.** There's no sign-up and no SSH Organizer server.
- **No hidden connections.** SSH Organizer only connects to the sync storage you choose and, if you turn on the status check, to your servers' SSH ports. Providers are recognized from the address alone, without any lookup. **Test connection** and **Set up SSH key** run your own `ssh`, `ssh-keygen` and `ssh-add`, only when you start them.
- **Your storage, your keys.** Synced data is end-to-end encrypted. Storage passwords and your master key are kept in your operating system's secure credential store.
- **Good to know:** the organization data on your own computer, and files you export, are **not** encrypted. Treat exported files like any other sensitive configuration.

See [SECURITY.md](https://github.com/flentem/SSH-Organizer/blob/main/SECURITY.md) for details.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `sshOrganizer.sync.interval` | `300` | How often to check for changes from other computers, in seconds. `0` turns this off. |

Everything else, such as appearance, sync, backups and import/export, is in SSH Organizer's own settings: click the gear icon in the sidebar.

## Requirements

- VS Code 1.85 or later.
- [Remote - SSH](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-ssh), which is installed automatically.
- An SSH client. One is built into Windows 10 and later, macOS and Linux.

## Feedback and contributing

More information is on [sshorganizer.com](https://sshorganizer.com). Found a bug or have an idea? [Open an issue](https://github.com/flentem/SSH-Organizer/issues). SSH Organizer is open source under the [MIT license](https://github.com/flentem/SSH-Organizer/blob/main/LICENSE); see the [contributing guide](https://github.com/flentem/SSH-Organizer/blob/main/CONTRIBUTING.md) to build it yourself or help out.
