<p align="center"><img src="ui/mark.svg" width="80" alt=""></p>

# KeyTomo

一串 · キートモ

[Website](https://keytomo.leeguoo.com/en/) · [简体中文](README.md) · [日本語](README.ja.md) · [Deployment](CLOUD.md) · [Compatibility tests](docs/verification.md) · [Security](SECURITY.md)

A self-hosted password manager for one person. Use the web vault, a browser extension or the CLI against the same encrypted records. Selected Bitwarden clients can connect directly to your server.

**Developer preview. Use synthetic data only.** KeyTomo has not had an independent security audit. Keep your original vault and backups.

![KeyTomo showing fictional accounts](docs/vault.png)

[Unlock](docs/auth.png) · [Mobile list](docs/mobile.png) · [Mobile details](docs/detail.png)

**iPhone internal beta**  Open TestFlight with the invited account and accept the KeyTomo invitation to install 0.3.1 (2). Use your own KeyTomo HTTPS server and synthetic data only. The unsigned IPA on GitHub is for developers.

[Download KeyTomo 0.3.1 for macOS, Android, browsers and the command line](https://github.com/leeguooooo/bitwarden-use-server/releases/tag/v0.3.1-preview.1).

## On the development branch

- In the browser extension, use the HTTPS origin of the current tab for a new login. For multi-step sign-in, choose Fill username only, Fill this login or Fill code only on the relevant page. Check the destination before each action.
- **Team access**. In Settings → Team access, add a member, then create a variable and choose readers. New variables default to owner-only. Guests need a sponsor and expiry date. Anyone with the private member link can read those assigned values. This does not give access to the personal vault. Use synthetic data only. See the [CLI guide](docs/team-cli.md) and [API](docs/teams-api.md).
- **[One-time tasks](docs/team-tasks.md)** let a member request one operation without receiving variable values. The owner approves a pinned local helper. That helper receives plaintext on standard input and must be trusted.
- **[Scheduled tasks](docs/team-machines.md#english)**. On a trusted Mac or Linux host, limit a fixed program to selected variables, a run count and an expiry. The scheduler passes only the grant ID. Anyone holding the machine credential can obtain the selected plaintext. Use synthetic data only.
- **Reader groups**. Under Team access, choose New reader group and select members and variables. Review the final readers for each variable before saving. Removing a group preserves direct grants and grants from other groups. Revoke a member link to block that link entirely.
- Optional [email verification](docs/shares.md) requires a link and a one-time code. Configure outbound email first. On Workers Free, recipients must be verified destination addresses.
- For logins and secure notes, choose [Create share link](docs/shares.md). Ordinary links can be forwarded. To restrict a link to a browser, ask the recipient to obtain a code at `/share` on the same server, then verify the fingerprint through another trusted channel. This verifies a browser key only. Revocation cannot recall copies.
- The development extension supports [one field at a time](EXTENSION.md), including empty single-choice dropdowns for city, state, country, numeric expiration month and four-digit year. Check the site and shipping or billing purpose before confirming. The site can read the value without a form submission. Use synthetic data only.
- Open Item versions under Folder and attachments. Tracking is off by default. When enabled it keeps up to 50 previous versions. Restoring fields keeps current attachments and, by default, the current folder. Choose Restore fields and original location or use `keytomo versions restore ITEM_ID VERSION_ID --with-folder` to return to the original folder by ID or to Unfiled. Deleted folders are never recreated.
- Alerts also flag matching items without files in the same folder and passwords matching the username, repeated characters or short blocks, and alphabet, digit or keyboard sequences. An exact match against saved past passwords in unlocked personal items also triggers an alert. This check does not fetch server versions or consult breach databases. No automatic merging or deletion.
- Move an item to Trash from its details or archive it under Folder and attachments. Restore from Settings within 30 days for Trash. Both locations are excluded from regular backups. Older clients and CLI `remove` still delete permanently.
- Use `keytomo generate --words` for six random English words separated by dots. Set `--length` to 6–10. Offline [EFF list](https://www.eff.org/dice), dice labels removed, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- To recover an unsaved password, opt into local history before generating. It defaults to off each time the editor opens. Unlock the same vault online in the same app or browser and choose Recover generated passwords. Up to 10 results can be recovered within 24 hours. Expired ciphertext is removed on next history access. Clear history at any time. The CLI keeps no history.
- Expand Password, passphrase and PIN options in the login editor or see `keytomo generate --help`. The CLI prints generated values in clear text. Avoid logged sessions.
- Add a section heading or related item under Custom field. Open the target to see incoming links. Headings are visible after unlock, so keep secrets out of them. Relationships only navigate this vault and grant no access.
- Edit text, hidden text, checkboxes and tags under Custom field. Tags are visible after unlock. Imported 1Password text tags work too.
- Search with `tag:"Work/Project A" type:login is:favorite`. Parent tags include children. Try `title:`, `user:`, `has:file` and the types `note`, `card`, `identity` or `ssh`.
- Open **Filter and sort** beside search to preview the result count for a host, item type, tag, username, filename, one-time code or update date. Reset clears panel criteria while keeping the current folder and sidebar selection. Locking clears the search.
- Try `keytomo search 'site:example.org has:otp -tag:Archived sort:recent'`. The host must match exactly. Use `file:"Project A"` for filenames or `is:untagged` for untagged items. Dates are UTC. `after:2026-01-01 before:2026-02-01` includes all of January and excludes February 1.
- Plain keywords search names, login usernames, website addresses and app IDs. URL credentials, query parameters, fragments, file contents, passwords, one-time code seeds and private notes are excluded. Keep secrets out of shell history.
- In the development build, choose Sign-in options in Settings or run `keytomo review --options`. [Guides](docs/sign-in-options.md) match saved sites locally. KeyTomo cannot tell whether another authenticator is already configured.
- Alerts and `keytomo review` check HTTP URLs and expiring or expired cards locally without contacting sites. The [team preview](docs/team-audit.md) only shows fictional data. Older store builds do not include these changes.

## Install the preview CLI

On macOS or Linux, with Homebrew:

```sh
brew install leeguooooo/tap/keytomo
keytomo --lang en setup
```

Without Homebrew. The installer checks the download against the checksum of the same release, which does not independently authenticate the publisher:

```sh
curl -fsSL https://github.com/leeguooooo/keytomo/releases/latest/download/install.sh | sh
"$HOME/.local/bin/keytomo" --lang en setup
```

The installer preserves your existing `bwu`. Choose 1 for an existing server, 2 for a new Cloudflare deployment or 3 to use your original Bitwarden service. For option 2, [create a Cloudflare account](https://dash.cloudflare.com/sign-up) if needed, configure a workers.dev subdomain and install Wrangler 4.151.3 or later. Confirm with `deploy`, authorize Wrangler and select your account if prompted. The public Worker, D1 database and notifications share your account quotas. Your current plan stays in effect, including any applicable charges.

## Try it locally

Use Node.js 24.2 or later. No npm dependencies or cloud account are needed for this demo.

```sh
git clone --branch rewrite --single-branch https://github.com/leeguooooo/bitwarden-use-server.git keytomo
cd keytomo
npm run dev
```

Open the URL printed in your terminal. Enter a test email, a test master password of at least 14 characters and the one-time setup code. The server listens on loopback and stores records in memory. Stopping the process clears the vault. Select English, Japanese or Simplified Chinese on the login screen or in settings.

Open another terminal in the same directory and run `./bin/keytomo setup`. The previous `./bin/keytuft` and `./bin/bwu` commands still work. Choose 1 to connect to this server. Choose 2 to deploy to a Cloudflare account you control with Wrangler. Choose 3 to configure an isolated profile for an existing installation of bitwarden-use. Option 3 leaves your data on the original service.

## Attachments

On the development branch, Bitwarden CLI 2026.11.2 and bitwarden-use 0.12.9 edited the same restored login with two files in a local test. The legacy CLI also uploaded and downloaded files. The official CLI required Premium for downloads. [Test scope](docs/verification.md)

Use CLI 0.2.2 preview or this branch. Run `keytomo list` for the item ID. Use the attachment ID from the listing below. Downloads are plaintext and require a new private path. Deletion is permanent and requires typing `remove`. The official Bitwarden CLI requires Premium to download attachments.

On macOS and Linux, the development CLI supports `keytomo document add ./sample.bin` to [save a standalone document](STORAGE.md). Enter a title and confirm. The command verifies the saved bytes before returning the item and file IDs.

```sh
keytomo attachment upload ITEM_ID ./sample.bin
keytomo attachment list ITEM_ID
keytomo attachment download ITEM_ID FILE_ID ./saved.bin
keytomo attachment remove ITEM_ID FILE_ID
```

## Import passwords

Choose Import items in the web vault or run `keytomo import ./sample.csv --preview` after setup. KeyTomo recognizes Apple Passwords, Chrome, Edge and Firefox CSV files, 1Password CSV and unencrypted 1PUX v3 archives, and unencrypted personal Bitwarden JSON. Review counts and skip reasons before removing `--preview` and typing `import`. The development branch imports 1PUX documents and explicitly referenced section files up to 1 MiB each. Passkeys and unverifiable attachments cause the entire item to be skipped. Keep the original vault. Protect plaintext exports and remove them after verification. See [migration limits](MIGRATION.md).

## Work with your vault

```sh
./bin/keytomo add
./bin/keytomo search example
./bin/keytomo get Example
./bin/keytomo review
./bin/keytomo backup ./backup.json
```

Each command prompts for the master password. The CLI masks passwords unless you pass `--reveal`. The command `code` prints the current one-time password for a login with a TOTP secret.

- **Offline drafts**. Enable [offline access](OFFLINE.md) on a trusted device first. Sync once with the updated client. The development build stores encrypted drafts for new and existing items separately from the read-only snapshot. If creation is interrupted, retry the same draft to avoid duplicates. Sign in online and review drafts in Settings. Choose which version to keep for each conflict. Drafts never upload automatically.
- **Browser**. For Chrome, Edge or Brave, run `npm run extension` and load the unpacked dist/extension directory. Use `npm run firefox` for a temporary Firefox build. The [Safari project](EXTENSION.md) is experimental and needs on-device verification. Choose an account explicitly. KeyTomo checks the exact HTTPS origin and the active document before filling and does not submit the form.
- **Bitwarden**. Create the owner account in KeyTomo first. Select [self-hosted](https://bitwarden.com/help/change-client-environment/) and paste the HTTPS root URL. The official CLI and Chrome extension have been tested with personal logins. See the verification record for boundaries.
- **Migration**. Preview an unencrypted personal Bitwarden export with `./bin/keytomo import ./sample.json`. Add `--map-folders` to preserve folder paths as encrypted custom fields. Keep plaintext exports out of source control and cloud storage.
- **Attachment recovery on the development branch**. Update the server and schema first. Restore and copy commit each item with all its attachments. After an interruption, sync and [preview again](BACKUP.md).
- **Check a backup offline**. Choose Check backup before signing in or run `keytomo verify-backup ./backup.json` in the development build. Enter the separate backup password. The check reports the date and counts without importing anything. It cannot tell whether a source item was omitted.
- **Recovery**. Use a separate backup password. After initializing a destination vault, run `./bin/keytomo restore ./backup.json`. Review the counts before confirming. The client checks that restored records can be read back. The encrypted backup includes individual records, folder paths and attachments. Server configuration, sessions and empty folders are excluded.
- **Offline**. Enable an encrypted read-only snapshot on a trusted device. Check the snapshot date before using it. Sign in online to make changes.

The [one-use recovery file](docs/account-recovery-design.md) is a local development drill only. Hosted vaults cannot use it. Keep an independent [encrypted backup](BACKUP.md). Never send a recovery file to support or an AI assistant.

Run `keytomo activity --failures` for up to seven days of rejected account/password and second-factor requests. Counts are grouped into 15-minute intervals and capped at 64+ per category.

Use Account security → Sign-in and security history or `keytomo activity` to review up to 500 successful events. Check for gaps when exporting with `--after 120 --json`. [Scope and limitations](docs/devices.md)

Use Account security to change your master password, end all sessions or enroll an independent TOTP authenticator. Keep all eight single-use recovery codes offline. Each code still requires the master password. After using a recovery code, you have five minutes to turn off two-step login with the master password.

[Read and inject](docs/cli-references.md) validate personal vault references without printing values. Plaintext output requires `--reveal` and interactive confirmation. Verify any redirection yourself.

The CLI supports [one-shot approvals](docs/AGENT.md) for trusted native programs. Personal folders and encrypted attachments up to 1 MiB each are available online. The [Android patch](https://github.com/leeguooooo/bitwarden-use-server/releases/tag/v0.2.1-android.1) passed [cancellation and confirmed autofill](https://github.com/leeguooooo/bitwarden-use-server/actions/runs/52721044953/job/163170963139) on an Android 15 emulator after a retry. On a Xiaomi phone with Android 16, the first request timed out. Subsequent checks verified the app certificate, cancellation, filtering and both fields after confirmation. iOS password autofill still needs device testing. KeyTomo does not currently provide organization sharing or a way to retrieve a forgotten master password. The macOS preview is signed and notarized. Android uses a separate preview signing key. The simulator build runs on Apple Silicon Macs. The [unsigned iPhone IPA](https://github.com/leeguooooo/bitwarden-use-server/releases/tag/v0.2.0-ios.1) needs development signing and provisioning for both the app and its AutoFill extension before installation.

KeyTomo is an independent project and is not affiliated with Bitwarden.

The [verification record](docs/verification.md) covers a disposable public Cloudflare deployment, an Android device syncing with it, an in-place server redeploy and session revocation. The test instance was removed. The published extension also passed a fresh Edge profile check. Biometric approval and passkeys still require hardware tests.

## Device-only passkeys (experimental)

The Android 14+ provider requires an associated native app and strong biometrics. The iOS 18+ provider requires a signed device build with the appropriate entitlement and Secure Enclave. Neither provider has passed physical-device acceptance yet. These new device credentials do not sync or travel with vault backups. Keep a separate sign-in method before testing or removing the app. The importer still skips records containing Bitwarden passkeys.

## Maintain a deployment

Run `keytomo server status` or `keytomo server doctor` without unlocking the vault. The latter checks the configured origins and unauthenticated sync protection. Before `keytomo server upgrade`, install the desired CLI version, back up your deployment state and run `keytomo server backup ./before-upgrade.json`. The upgrade uses the installed Worker, requires confirmation and targets only an existing locally managed workers.dev instance. `keytomo server restore ./before-upgrade.json` restores personal records to the currently connected vault. It does not recover the deployment keys or a complete D1 database.
