# Security Policy

## Reporting a vulnerability

Please report vulnerabilities **privately**: open the repository's [Security tab](https://github.com/flentem/SSH-Organizer/security) and click **Report a vulnerability**. Do not open a public issue for security problems.

Please include:
- the affected version;
- what an attacker can do;
- steps to reproduce.

Use fictional hosts and credentials in reports.

This is a volunteer-maintained project, so response times are not guaranteed. Reports will be acknowledged and fixes released as soon as practical.

## Supported versions

Only the latest released version receives security fixes.

## Security model

The extension has **not** been independently security-audited. The information below describes how it is designed. It is not a guarantee.

### What the extension does and does not do

- It never opens SSH connections itself. Connections, terminals, saved commands and port forwards use Microsoft Remote - SSH or your own OpenSSH client.
- It has no telemetry and no account. It makes no network connections of its own, except to the storage you configure for synchronization and, only if you turn it on, the reachability check: a TCP connection to each host's SSH port (and the DNS lookup for it), without sending data or logging in.
- It never reads private key files or passwords, and never stores or synchronizes them. The host form can write the *path* of a key file (`IdentityFile`) and a jump host (`ProxyJump`) to the local SSH configuration; these are not synchronized.

### Local data

- **Organization data** (groups, display names, colors, folders, and the hostnames, users and ports of synchronized hosts) is kept in VS Code's extension storage. It is **not encrypted** by the extension.
- **Storage credentials and the master key** are kept in VS Code SecretStorage, which uses the operating system's credential store.
- **JSON exports are plaintext.** Store them like other sensitive configuration.
  - On macOS and Linux they are created with permissions `0600`.
  - On Windows the file system's defaults apply.
- **SSH configuration changes:**
  - Before a change, the file is backed up next to the original with permissions `0600`.
  - The new content is written to a temporary file and then renamed into place.
  - The extension refuses to modify a configuration file that is a symbolic link.
- **The SSH configuration path** is read only from the **user** setting `remote.SSH.configFile`. A workspace you open cannot redirect where the extension writes.

### Synchronization

- **Encryption.** Snapshots are encrypted on your computer before upload:
  - AES-256-GCM, with a random 12-byte nonce for every upload;
  - the key is derived from your master key with scrypt (N = 32768, r = 8, p = 1) and a random 16-byte salt;
  - storage providers receive only ciphertext.
- **Master key.** Choose a strong, unique master key. If you lose it, synchronized snapshots cannot be decrypted.
- **Incoming snapshots are untrusted.**
  - They are validated against an allow-list of fields and limits before use.
  - Only hostnames, users and ports can be imported as SSH targets. Hosts that do not exist locally are added to your SSH configuration only after you approve them.
- **HTTPS (WebDAV, S3-compatible storage, GitHub Gist):**
  - normal certificate validation, which cannot be disabled;
  - redirects are not followed;
  - requests time out and response sizes are limited.
- **SFTP** runs your OpenSSH `sftp` in batch mode with `StrictHostKeyChecking=yes`. The host key must already be trusted, and authentication must work without prompts.
- **Concurrent writes.**
  - Providers that cannot detect concurrent writes publish only after you confirm.
  - Conflicts are never resolved automatically.

### Webviews

- **Content Security Policy:** scripts are allowed only with a per-load nonce, and only from the extension's own files. No remote content can be loaded.
- **Untrusted text:** user data is inserted as text, never as HTML.
- **Messages from the Webviews are untrusted.** The extension validates every message and only performs actions allowed for the selected row.

## Known limitations

- **Unencrypted local data.** The extension's own local data and exports are not encrypted. Anyone with access to your user account can read them.
- **Settings Sync, synced folders, GitHub Gist and SFTP** cannot detect concurrent writes. Publishing is manual for these providers, but two computers publishing at the same moment can still overwrite each other.
- **Conditional writes depend on the server.** WebDAV and S3-compatible servers must honor `If-Match` / `If-None-Match` for conflict detection to work.
- **Test coverage.** Provider behavior has been tested against local fakes, not against every real service.
