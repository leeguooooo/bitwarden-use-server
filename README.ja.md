<p align="center"><img src="ui/mark.svg" width="96" alt=""></p>
<h1 align="center">キートモ · KeyTomo</h1>
<p align="center"><strong>パスワードを、自分の Cloudflare アカウントに。</strong></p>
<p align="center">1 人で使うセルフホスト型のパスワードマネージャーです。サーバーの管理は不要で、Bitwarden のクライアントからも使えます。</p>

<p align="center">
  <a href="https://github.com/leeguooooo/keytomo/releases/latest"><img src="https://img.shields.io/github/v/release/leeguooooo/keytomo?include_prereleases&label=release&color=6C5CE7" alt="最新リリース"></a>
  <a href="https://github.com/leeguooooo/keytomo-server/actions/workflows/verify.yml"><img src="https://github.com/leeguooooo/keytomo-server/actions/workflows/verify.yml/badge.svg?branch=rewrite" alt="テスト"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Strict-6C5CE7" alt="ライセンス: PolyForm Strict 1.0.0"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · 日本語</p>
<p align="center"><a href="https://keytomo.leeguoo.com/ja/">公式サイト</a> · <a href="#はじめる">はじめる</a> · <a href="#乗り換える理由">乗り換える理由</a> · <a href="https://keytomo.leeguoo.com/ja/migrate/">移行</a> · <a href="https://keytomo.leeguoo.com/ja/self-host/">セルフホスト</a> · <a href="docs/guide.ja.md">利用ガイド</a></p>

<p align="center">
  <img src="docs/vault.ja.png" width="73%" alt="架空のアカウントを表示した KeyTomo の Web 画面">
  <img src="docs/mobile.ja.png" width="22%" alt="スマートフォンで開いた同じ保管庫">
</p>

> [!WARNING]
> **開発者向けプレビューです。テストデータだけを使ってください。** 第三者によるセキュリティ監査は受けていません。今のパスワードマネージャーと並べて試し、本物のパスワードはまだ移さないでください。

## 特長

- **自分の Cloudflare アカウントで動きます。** Worker と D1 データベースが 1 つずつ。VPS も Docker も独自ドメインも要りません。
- **端末を出る前に暗号化します。** サーバーに保存されるのは暗号文です。ただし、メールアドレス、項目数、日時などのメタデータはサーバーから見えます。
- **Bitwarden のクライアントに対応。** 公式 CLI と Chrome 拡張機能で、個人のログイン項目を検証済みです。
- **ログイン以外も保存できます。** メモ、カード、個人情報、SSH 鍵、ワンタイムコード、フォルダー、タグ、1 件 1 MiB までの添付ファイルに対応します。
- **ターミナルでも使えます。** `keytomo` で検索、表示、パスワード生成、バックアップ、復元ができます。
- **いつでもやめられます。** 暗号化バックアップは別の KeyTomo サーバーに復元でき、Bitwarden のクライアントからも保管庫を読めます。
- **3 つの言語。** アプリと CLI は英語、簡体字中国語、日本語に対応しています。

## 乗り換える理由

今のパスワードマネージャーで困っていなければ、移る必要はありません。KeyTomo は、保管庫を自分で持ちたいけれどサーバーの管理はしたくない人に向いています。

| 今使っているもの | KeyTomo で変わること | そのまま使うほうがよい場合 |
| --- | --- | --- |
| **1Password** | KeyTomo に購読料はかかりません。保管庫は提供元のクラウドではなく、自分の Cloudflare アカウントに置かれます。 | 家族やチームで共有する、パスキーを同期する、サポートのある成熟した製品がほしい。 |
| **Bitwarden** | マシンを管理せずにセルフホストできます。KeyTomo のアプリでは、Premium なしでワンタイムコードと添付ファイルを使えます。検証済みの Bitwarden クライアントは引き続き使えます。 | 組織機能や監査済みの製品が必要、または公式の無料プランで足りている。 |
| **Apple のパスワード（キーチェーン）** | Apple 以外でも、Android アプリ、Linux の CLI、Web から使えます。カード、メモ、SSH 鍵、ファイルも保存できます。 | 端末がすべて Apple 製で、主にログイン情報とパスキーを保存している。 |
| **Vaultwarden** | コンテナー、リバースプロキシ、TLS 証明書の管理が要りません。 | 使い慣れたサーバーがある、または複数人で使う。 |

パスキーはインポートでは移せません。元の場所に残してください。

## はじめる

### 手元で試す

Node.js 24.2 以上が必要です。アカウント登録も npm パッケージも要りません。

```sh
git clone --branch rewrite --single-branch https://github.com/leeguooooo/keytomo-server.git
cd keytomo-server
npm run dev
```

表示されたアドレスを開き、初期設定コードを入力します。データはメモリー上にだけあり、プロセスを終了すると消えます。

### CLI を入れて自分のサーバーを作る

macOS と Linux で Homebrew を使う場合：

```sh
brew install leeguooooo/tap/keytomo
keytomo --lang ja setup
```

Homebrew を使わない場合：

```sh
curl -fsSL https://github.com/leeguooooo/keytomo/releases/latest/download/install.sh | sh
"$HOME/.local/bin/keytomo" --lang ja setup
```

**2** を選ぶと Cloudflare にデプロイします。[Cloudflare アカウント](https://dash.cloudflare.com/sign-up)と Wrangler 4.151.3 以上が必要です。KeyTomo が料金プランを変更することはなく、使用量はアカウントの上限に含まれます。手順は[セルフホストの説明](https://keytomo.leeguoo.com/ja/self-host/)をご覧ください。

> [!IMPORTANT]
> `~/.local/share/keytomo/.local/cloud` を暗号化してバックアップしてください。デプロイ用の鍵を失うと、ログインできなくなるおそれがあります。

## パスワードを移す

| 移行元 | 書き出し形式 | 取り込まないもの |
| --- | --- | --- |
| 1Password | 1PUX（推奨）または CSV | パスキーを含む項目、1 MiB を超えるファイル |
| Bitwarden | 個人用保管庫の暗号化されていない JSON | パスキーや添付ファイルを含む項目、組織の項目 |
| Apple のパスワード | CSV | パスキー、証明書 |
| Chrome、Edge、Firefox | CSV | パスキー |

```sh
keytomo import ./export.1pux --preview   # 新規、重複、スキップの件数だけを表示し、書き込まない
keytomo import ./export.1pux             # 確認してから書き込む
```

書き出したファイルには平文のパスワードが入っています。結果を確認したら削除し、元の保管庫は残しておいてください。詳しくは[移行の説明](https://keytomo.leeguoo.com/ja/migrate/)へ。

## 対応プラットフォーム

| プラットフォーム | 状態 |
| --- | --- |
| Web | プレビュー。自分のサーバーから配信 |
| macOS と Linux の CLI | プレビュー。[インストール](https://keytomo.leeguoo.com/ja/install/) |
| Chrome、Edge、Brave | プレビュー。デベロッパーモードで手動読み込み |
| Firefox | 一時インストール用の開発版 |
| Android | プレビュー APK。[ダウンロード](https://keytomo.leeguoo.com/ja/android/) |
| macOS アプリ | Apple シリコン向けプレビュー。署名・公証済み |
| iPhone | TestFlight の内部テストのみ |
| Safari | 実験段階。実機では未検証 |

## セキュリティ

- 鍵は端末上で PBKDF2-SHA256（600,000 回）により導出します。形式は Bitwarden 互換です。
- マスターパスワードを忘れるとリセットできません。別に保存した暗号化バックアップからのみ項目を復元できます。
- Web 版は自分のサーバーが配信するコードを実行します。Cloudflare アカウントを操作できる人は、そのコードを書き換えられます。

脆弱性は公開の Issue に書かず、leeguooooo@gmail.com までお知らせください。本物のパスワードや書き出したファイルは添付しないでください。

## ドキュメント

- [インストール](https://keytomo.leeguoo.com/ja/install/) · [セルフホスト](https://keytomo.leeguoo.com/ja/self-host/) · [移行](https://keytomo.leeguoo.com/ja/migrate/) · [Android](https://keytomo.leeguoo.com/ja/android/)
- [利用ガイド](docs/guide.ja.md)。開発ブランチだけの機能も含みます
- 英語：[セキュリティ](SECURITY.md)、[デプロイ](CLOUD.md)、[バックアップ](BACKUP.md)、[移行の詳細](MIGRATION.md)、[ブラウザー拡張機能](EXTENSION.md)
- 現在は中国語のみ：[検証記録](docs/verification.md)

## 開発

```sh
npm test             # 単体テスト
npm run extension    # ブラウザー拡張機能をビルド
```

Web、拡張機能、ネイティブアプリは `ui/` を共有しています。サーバーは `worker/`、CLI は `cli/`、Tauri アプリは `src-tauri/` にあります。質問や不具合の報告は [Issues](https://github.com/leeguooooo/keytomo-server/issues) へどうぞ。

## ライセンス

ソースは公開していますが、KeyTomo はオープンソースではありません。個人利用などの非商用目的では [PolyForm Strict 1.0.0](LICENSE) のもと無料で使えます。商用利用、改変版の作成、再配布には許可が必要です。Shikigami からインストールした場合は、勤務先での業務利用も認めます。範囲は[追加許諾](LICENSE-SHIKIGAMI.md)をご覧ください。第三者の著作物は [NOTICE](NOTICE) をご覧ください。

KeyTomo は独立したプロジェクトです。Bitwarden、1Password、Apple、Cloudflare との提携や承認関係はありません。
