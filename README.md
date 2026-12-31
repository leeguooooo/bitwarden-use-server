<p align="center"><img src="ui/mark.svg" width="96" alt=""></p>
<h1 align="center">KeyTomo</h1>
<p align="center"><strong>Your passwords, on your own Cloudflare account.</strong></p>
<p align="center">A self-hosted password manager for one person. No server to look after, and it works with Bitwarden clients.</p>

<p align="center">
  <a href="https://github.com/leeguooooo/keytomo/releases/latest"><img src="https://img.shields.io/github/v/release/leeguooooo/keytomo?include_prereleases&label=release&color=6C5CE7" alt="Latest release"></a>
  <a href="https://github.com/leeguooooo/keytomo-server/actions/workflows/verify.yml"><img src="https://github.com/leeguooooo/keytomo-server/actions/workflows/verify.yml/badge.svg?branch=rewrite" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Strict-6C5CE7" alt="License: PolyForm Strict 1.0.0"></a>
</p>

<p align="center">English · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a></p>
<p align="center"><a href="https://keytomo.leeguoo.com/en/">Website</a> · <a href="#quick-start">Quick start</a> · <a href="#why-switch">Why switch</a> · <a href="https://keytomo.leeguoo.com/en/migrate/">Migrate</a> · <a href="https://keytomo.leeguoo.com/en/self-host/">Self-host</a> · <a href="docs/guide.md">User guide</a></p>

<p align="center">
  <img src="docs/vault.en.png" width="73%" alt="KeyTomo web vault with fictional accounts">
  <img src="docs/mobile.en.png" width="22%" alt="The same vault on a phone">
</p>

> [!WARNING]
> **Developer preview. Use test data only.** KeyTomo has not had an independent security audit. Try it next to your current password manager, and do not move your real passwords yet.

## Features

- **Runs on your Cloudflare account.** One Worker and one D1 database. No VPS, Docker or domain name needed.
- **Encrypted before it leaves your device.** The server stores ciphertext. It can still see metadata such as your email, item counts and timestamps.
- **Works with Bitwarden clients.** The official CLI and Chrome extension have been tested with personal logins.
- **More than logins.** Notes, cards, identities, SSH keys, one-time codes, folders, tags and attachments up to 1 MiB each.
- **Made for the terminal too.** Search, read, generate, back up and restore with `keytomo`.
- **Easy to leave.** Encrypted backups restore into any KeyTomo server, and Bitwarden clients can read the vault.
- **Three languages.** English, Simplified Chinese and Japanese, in the apps and the CLI.

## Why switch

If your current password manager suits you, there is no need to move. KeyTomo is for people who want to hold the vault themselves without running a server.

| You use | What KeyTomo changes | Stay where you are if |
| --- | --- | --- |
| **1Password** | No subscription to KeyTomo. The vault sits in your own Cloudflare account instead of the vendor's cloud. | You share with family or a team, sync passkeys, or want a mature product with support. |
| **Bitwarden** | Self-hosting without a machine to maintain. KeyTomo's own apps include one-time codes and attachments without a Premium plan. You can keep using tested Bitwarden clients. | You need organizations or an audited product, or the hosted free plan already covers you. |
| **Apple Passwords** | Works outside Apple devices, with an Android app, a Linux CLI and a web vault. Also stores cards, notes, SSH keys and files. | All your devices are Apple and you mainly store logins and passkeys. |
| **Vaultwarden** | No container, reverse proxy or TLS certificate to run. | You have a server you like, or need several users. |

Passkeys do not move with any import. Keep them where they are.

## Quick start

### Try it on your computer

This needs Node.js 24.2 or later, and no account or npm packages.

```sh
git clone --branch rewrite --single-branch https://github.com/leeguooooo/keytomo-server.git
cd keytomo-server
npm run dev
```

Open the address it prints and enter the setup code. The vault lives in memory and disappears when you stop the process.

### Install the CLI and create your own server

On macOS or Linux, with Homebrew:

```sh
brew install leeguooooo/tap/keytomo
keytomo --lang en setup
```

Without Homebrew:

```sh
curl -fsSL https://github.com/leeguooooo/keytomo/releases/latest/download/install.sh | sh
"$HOME/.local/bin/keytomo" --lang en setup
```

Choose **2** to deploy to Cloudflare. You need a [Cloudflare account](https://dash.cloudflare.com/sign-up) and Wrangler 4.151.3 or later. KeyTomo does not change your plan, and usage counts toward your account's limits. The [self-hosting guide](https://keytomo.leeguoo.com/en/self-host/) covers each step.

> [!IMPORTANT]
> Keep an encrypted copy of `~/.local/share/keytomo/.local/cloud`. If you lose these deployment keys, you may not be able to sign in again.

## Bring your passwords

| From | Export as | Not imported |
| --- | --- | --- |
| 1Password | 1PUX (preferred) or CSV | Items with passkeys, files over 1 MiB |
| Bitwarden | Personal vault, unencrypted JSON | Items with passkeys or attachments, organization items |
| Apple Passwords | CSV | Passkeys, certificates |
| Chrome, Edge, Firefox | CSV | Passkeys |

```sh
keytomo import ./export.1pux --preview   # counts new, duplicate and skipped items, writes nothing
keytomo import ./export.1pux             # asks before it writes
```

The export file contains your passwords in plain text. Delete it once you have checked the result, and keep your old vault. See the [migration guide](https://keytomo.leeguoo.com/en/migrate/).

## Platforms

| Platform | Status |
| --- | --- |
| Web | Preview, served by your own server |
| CLI for macOS and Linux | Preview, [install](https://keytomo.leeguoo.com/en/install/) |
| Chrome, Edge, Brave | Preview, loaded by hand in developer mode |
| Firefox | Temporary development build |
| Android | Preview APK, [download](https://keytomo.leeguoo.com/en/android/) |
| macOS app | Signed and notarized preview for Apple Silicon |
| iPhone | Internal TestFlight only |
| Safari | Experimental, not yet tested on a device |

## Security

- Keys are derived on your device with PBKDF2-SHA256 at 600,000 iterations, in a Bitwarden-compatible format.
- A forgotten master password cannot be reset. Only a separate encrypted backup lets you recover your items.
- The web vault runs code sent by your server. Anyone who controls your Cloudflare account could change that code.

Please do not post vulnerabilities in a public issue. Email leeguooooo@gmail.com, without real passwords or exports.

## Documentation

- [Install](https://keytomo.leeguoo.com/en/install/) · [Self-host](https://keytomo.leeguoo.com/en/self-host/) · [Migrate](https://keytomo.leeguoo.com/en/migrate/) · [Android](https://keytomo.leeguoo.com/en/android/)
- [User guide](docs/guide.md), with every feature and the ones still on the development branch
- [Security model](SECURITY.md) · [Deployment](CLOUD.md) · [Backups](BACKUP.md) · [Migration details](MIGRATION.md) · [Browser extension](EXTENSION.md)
- In Chinese for now: [test records](docs/verification.md) and most other files in `docs/`

## Development

```sh
npm test             # unit tests
npm run extension    # build the browser extension
```

The web vault, extension and native apps share `ui/`. The server is in `worker/`, the CLI in `cli/` and the Tauri app in `src-tauri/`. Questions and bug reports are welcome in [Issues](https://github.com/leeguooooo/keytomo-server/issues).

## License

The source is public, but KeyTomo is not open source. It is free for personal and other noncommercial use under [PolyForm Strict 1.0.0](LICENSE). Commercial use, modified versions and redistribution need permission. People who install KeyTomo through Shikigami may also use it at work, under a separate [additional permission](LICENSE-SHIKIGAMI.md). Third-party parts are listed in [NOTICE](NOTICE).

KeyTomo is an independent project. It is not affiliated with or endorsed by Bitwarden, 1Password, Apple or Cloudflare.
