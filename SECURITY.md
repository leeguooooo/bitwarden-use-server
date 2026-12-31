# Security boundaries

English · [简体中文](SECURITY.zh-CN.md)

For testing only. Report security issues privately to leeguooooo@gmail.com. Do not attach a real vault, setup codes, access tokens or plaintext exports.

## What is protected

- The personal vault uses Bitwarden-compatible PBKDF2-SHA256 (600,000 iterations), EncString type 2 and per-item keys. Keys are derived on the client. The login verifier can be used to authenticate, so protect it like a password. The server can see metadata such as email, request origin, time, item count, type, size and IDs.
- Setup requires a random SETUP value that is separate from PEPPER. A singleton constraint in the database blocks a second registration. If PEPPER is lost, sign-in fails. `.local/cloud` on the deployment machine contains sensitive files and needs its own encrypted backup.
- [Sign-in and security records](docs/devices.md) store metadata in the self-hosted database, such as time, event type and random session numbers. At most the latest 500 events can be read, plus one database boundary record. Removing a session does not prove that offline copies are gone, and an automatic client refresh does not prove that a person was present. Failed sign-ins are counted per site and time window and stored separately, without the account, password proof or code from the request. The history shares a database with account data, so it cannot independently prove that the database was never modified.
- Access tokens are checked against digests in the database and last 1 hour. Refresh tokens rotate. Locking a client tries to sign out, but the server session may survive a network failure or a client that is simply closed. Official clients manage their own sessions.
- New clients must send a version identifier to edit or delete. The official-compatible endpoints accept writes without one, so keep an independent backup if several devices edit at once. The delete button in the new web vault moves personal items and attachments to Trash, where they cannot be recovered after 30 days. Archived items do not expire. Older clients, the CLI `remove` command and the original DELETE endpoint still delete permanently. See [archive and trash](docs/shelf.md).
- The web vault runs scripts served by the server. If the deployment account, build chain or browser is compromised, an attacker may read unlocked content. Client memory, the system clipboard, terminal history and unencrypted migration files are outside the server-side encryption boundary.

## Password and item history

Choosing to keep the old password writes it to the current item's passwordHistory field. Turning on [item versions](docs/versions.md) separately lets the server keep up to 50 old ciphertext versions when the item body changes later. These may contain passwords and one-time code secrets you have since removed. The two settings are independent. Turning off item versions does not clear passwordHistory from the current item. Regular exports include that field but not the server's version list.

The editor's generation history is off by default. When enabled, it stores the last 10 generated results encrypted on the device, including values you never saved. The 24-hour limit is a recovery window in the interface based on the device clock. Expired ciphertext is removed the next time the history is accessed. Clearing it, changing the master password or deleting the account does not erase copies on other devices, in system snapshots or in third-party backups.

## Original vault recovery drill in development

[The drill](docs/account-recovery-design.md) is off by default. The CLI and the test server each need an explicit switch, and only a loopback server and test accounts are accepted. Public deployments do not support this flow. The recovery file holds two pieces of private material, one for local unsealing and one for signed authorization, and a separate six-digit code is still required. Do not keep your only authenticator seed or recovery material in the same vault. An old file stops working after it is reissued or revoked, after a password change, a two-step login change, a global sign-out or an access reset, and once recovery completes. Server-side revocation cannot destroy old databases or files that were already copied.

Recovery invalidates all member links, shares and download tickets. It keeps personal items and the owner's team data. Existing connections are told to recheck their session, but delivery of that signal is not guaranteed. The loopback drill supports local notifications in a separate process, with records still on the same device. Off-site notification and an independent security audit are not done, so recovery stays disabled on public servers.

## Before real passwords

Independent review is needed for cryptographic interoperability, account and device revocation, replay protection, malicious server responses, browser injection and the supply chain. Two-step login, password changes, session revocation and backup restore have been tested with synthetic data. Disaster recovery, capacity and rate limits, native background privacy and signed distribution still need verification. First-party regression tests are not an independent audit and do not show that KeyTomo is safer than existing password managers.

## Local data and recovery

- Offline access is off by default. When enabled, an encrypted snapshot is stored in browser storage for the current server and email. Deleting items on the server or revoking a session cannot erase a copy that is already offline. A lost device carries the risk of offline master password guessing. Do not enable this on a shared computer.
- Exported item backups use a separate password. They contain old passwords, one-time code secrets and history, and cannot be recalled from the server once leaked. Check the source and creation time before restoring. The backup file does not include deployment keys.
- Quick unlock on macOS applies only to the current session, and locking manually ends that session. While paused for Touch ID, a revocable online session is still kept, and resuming requires system authorization again. After resuming by fingerprint, you must enter the master password again before the local offline snapshot can be updated.
- If a site's TOTP seed and password are in the same vault, a compromised vault affects both. Decide whether to keep them apart based on the risk of the account.
- Live notifications are a preview. Access layers and proxies must not log full URLs or authentication headers, because WebSocket requests may carry an access token in the query string.

## Authentication and data scope

- The server has to verify the account's two-step login secret. D1 stores it as ciphertext sealed with a separately derived key, and keeps only keyed check values for recovery codes. Protect PEPPER, database backups and your recovery codes separately.
- Changing the master password rewraps the vault key. It does not re-encrypt every old backup. If you suspect the key has leaked, move to a new vault and change the actual site credentials.
- Attachment size, ownership and time are metadata. Download tickets work once within 60 seconds. Proxies must not log their URLs.
- One-time local approval gives plaintext only to the process the user approved. That trusted process is responsible for safe use and cleanup. See [AGENT.md](docs/AGENT.md).

## Devices and revocation

- The online interface checks the session every minute. On a 401 for the current session, it clears local decryption keys, items and dialogs together. Stale requests do not affect a session that has signed in again. A network failure may delay detection. Offline copies and keys on another device do not disappear when the server revokes a session.
- Device passkeys belong to the operating system's provider. Signing out of the vault, changing the password or restoring does not delete or move them. Keep another sign-in method until you revoke the passkey on the target site. The preview has no interface for deleting device keys one by one.

## Temporary shares

[Ordinary share links](docs/shares.md) contain a separate decryption key. The server stores ciphertext, a random identifier, the expiry time and the remaining count. The receiving page fetches the ciphertext only after a click. Anyone with the link can read the selected content, so a link does not verify the recipient. A share is independent of the original item: changing, archiving or deleting the item does not revoke it. Keep links out of logs, tickets and public channels. If the web code from the server cannot be trusted, or a device is compromised, the decryption key may be read. Use synthetic data only until an independent security review has passed.

## Team access preview

Use synthetic data in an isolated environment only. A member link contains a long-lived access token and a separate decryption key, and is not bound to the recipient's identity. A leaked link is a leak of that member's access. Revoke it immediately, review the affected guests, grants and delivery records, and rotate the actual credentials at the system that issued them. Revocation cannot recall data already obtained. The server can see projects and environments, memberships, grant lists, versions and times. Member labels and variable contents are encrypted by the client. A delivery record only confirms that the server released ciphertext to that link, not that a client received or decrypted it.

Team data is not part of regular personal backups. Deleting the owner also removes the team and its resources. Changing only the personal master password, or signing out all devices, does not revoke separate member links. There is currently no enterprise SSO or administrator recovery. Delivery records can be read page by page and are not cleaned up automatically. See the [team API](docs/teams-api.md) and [management commands](docs/team-cli.md).

### Trust boundary for one-time tasks

[Tasks](docs/team-tasks.md) let a member request an operation. Members cannot choose the local command or change its arguments. After a task is claimed and before it starts, the current version, member, sponsor and session are checked again. Once launch authorization has been returned, data already handed to the program cannot be recalled. A timeout, exit by signal or broken input pipe may leave an uncertain external result, and nothing is retried automatically.

The trusted program receives the selected variables in plaintext. The operating system, the program, its loaded dependencies and any local account that can modify it are all inside the trust boundary. File digests and directory permission checks do not replace process isolation. Standard output and error are not passed to the member, but the program may still write files, use the network or have observable side effects. Authorize only fixed operations you have reviewed. The program path, arguments and selected variable names may appear in local configuration, so never use them to carry secrets.

### Scheduled grants (synthetic data preview)

A [machine credential](docs/team-machines.md) contains a separate token and decryption key. An administrator of the trusted host, or anyone who can copy the credential, may be able to read the selected values. The local client checks the program digest and fixed arguments. The server cannot force the credential holder to run only that program. The helper is not sandboxed. Never put secrets in program paths, arguments, task names, logs or scheduler configuration.

Claiming only uses up a run. Once launch permission has been issued, assume the machine may have obtained the values. Revocation cannot recall delivered ciphertext, plaintext or an operation that has started. If you suspect a leak, revoke the grant first, then rotate the values at their source and review past grants and external operations. Do not retry a task to find out an unknown result. When someone leaves, review member deliveries, one-time tasks and machine grants separately.

### Shares for a specific browser

On the development branch, a recipient can generate a public receiving code. Use it only after both sides have compared the fingerprint through a separate channel. The browser's private receiving key is kept in the site's IndexedDB. Signing out of the vault does not delete it, so remove it separately on the receiving page. The receiving public key protects the content key and the separate claim credential in the link. The server delivers ciphertext only after verifying the claim credential. This boundary does not hold if the site's scripts, the device or the browser profile are under someone else's control. It does not verify a real name, email or organization membership, and gives no hardware attestation.

### Shares with email verification

You must configure an outbound email channel explicitly. The self-hosted server handles the recipient addresses that both sides submit, and the email provider handles the address and one-time code. Do not forward the link and the code together. Shared mailboxes, mail forwarding or a compromised browser may let a third person claim the share. The code verifies access to the mailbox at that moment, not identity or organization membership. The database stores neither the plaintext code nor the recipient address. See [verification rules and limits](docs/shares.md).

## Checks before a personal item is filled

On the development branch, the browser, the Android account picker, CLI field references and local program approvals check the permission fields of personal items. Records that belong to an organization or a non-empty collection, require reprompt, are deleted or hide the password are excluded. Unexpected field types are also refused. The iOS credential extension requires the server to state the item's personal permissions explicitly. Separate team grants use their own API.

Before filling, the browser checks the selected record, page address and top-level document again. After confirmation, the CLI rechecks the record it read and the program digest. These checks use locally unlocked data. Later changes on the server need a new sync, and an offline snapshot cannot be recalled remotely. This restriction does not promise to hide metadata such as names in lists, and does not replace permission isolation on the server.

### Compatible writes and sharing scope

The server checks permission fields on the personal item endpoints and on writes from compatible clients. On creation it checks both the outer request and the inner item. Records marked with an organization, a non-empty collection, reprompt, hidden password, read-only or deleted cannot be written as ordinary personal items. Keep unsupported items in the original vault, and do not remove permission markers to get past the message. This rule does not add organization permission management to the personal vault.
