<p align="center"><img src="ui/mark.svg" width="80" alt=""></p>

# キートモ · KeyTomo

[公式サイト](https://keytomo.leeguoo.com/ja/) · [简体中文](README.md) · [English](README.en.md) · [動作確認の記録](docs/verification.md)

自分の Cloudflare アカウントで運用できる、個人用のパスワードマネージャーです。Web、ブラウザー拡張機能、コマンドラインから同じ保管庫を使えます。Bitwarden の公式 CLI と Chrome 拡張機能からも、個人のログイン項目を読み書きできます。

> [!WARNING]
> 開発者向けのプレビューです。第三者によるセキュリティ監査は受けていません。架空のデータだけで試し、元の保管庫とバックアップは残してください。1 つのサーバーで使えるアカウントは 1 つです。

![架空のアカウントを表示した保管庫](docs/vault.png)

[ロック解除](docs/auth.png) · [スマートフォンの一覧](docs/mobile.png) · [項目の詳細](docs/detail.png)

**iPhone 内部テスト**　招待されたアカウントで TestFlight を開き、KeyTomo の招待を承認して 0.3.1（2）をインストールしてください。自分の KeyTomo HTTPS サーバーとテストデータのみを使用してください。GitHub の未署名 IPA は開発者向けです。

## 開発ブランチの新機能

- ブラウザー拡張機能で新しいログインを作成する際、現在の HTTPS オリジンを設定できます。複数ページのログインでは、各ページで送信先を確認し、ユーザー名、ログイン情報、認証コードの入力を選択してください。
- **チームアクセス**。設定からメンバーを追加し、変数を作成して閲覧者を選択します。初期状態は所有者専用です。ゲストには保証人と有効期限が必要です。リンクを持つ人は割り当てられた値を閲覧できます。個人用保管庫へのアクセス権はありません。テストデータのみ使用してください。[CLI](docs/team-cli.md)・[API](docs/teams-api.md)。
- **[一度限りのタスク](docs/team-tasks.md)**。メンバーは変数の値を受け取らずに操作を申請できます。所有者が端末上で承認すると、指定したプログラムに標準入力で平文が渡ります。信頼できるプログラムだけを使用してください。
- **[定期タスク](docs/team-machines.md#日本語)**。信頼できる Mac または Linux 端末で指定のプログラムに変数、回数、期限を限定して許可します。スケジューラーには許可 ID だけを渡します。認証情報の保持者は選択した平文を取得できます。テストデータ専用です。
- **閲覧グループ**。チームアクセスから閲覧グループを作り、メンバーと変数を選択します。保存前に各変数の閲覧者を確認してください。グループを削除しても直接の許可と他のグループの許可は残ります。リンクからのアクセスをすべて止めるにはメンバーリンクを無効化します。
- ログイン項目とセキュアノートでは「フォルダーと添付ファイル」から共有リンクを作成できます。項目、有効期限、表示回数を選びます。リンクを知る人は誰でも閲覧できます。設定で取り消しても取得済みのコピーは回収できません。
- 「フォルダーと添付ファイル」から項目の履歴を開けます。初期状態では無効です。有効にすると最大 50 件の旧版を保持します。復元しても現在のフォルダーと添付は残ります。
- 同じフォルダーにある添付なしの重複候補、ユーザー名と同じパスワード、1文字の繰り返しを表示します。自動で統合や削除はしません。
- 詳細画面からゴミ箱へ移動し、30 日以内に設定から復元できます。「フォルダーと添付ファイル」からアーカイブできます。どちらも通常のバックアップには含まれません。旧版や CLI の `remove` は完全削除です。
- `keytomo generate --words` は英単語をランダムに 6 個選び、ドットで区切ります。`--length` で 6～10 語を指定できます。[EFF の単語リスト](https://www.eff.org/dice)（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）から番号を除いて同梱しています。
- [read と inject](docs/cli-references.md) は個人用保管庫への参照を確認します。平文出力には `--reveal` とその都度の承認が必要です。リダイレクト先はご自身で確認してください。
- 未保存のパスワードを復元する場合、生成前に端末の履歴を有効にしてください。編集画面を開くたびにオフになります。同じアプリまたはブラウザで同じ保管庫をオンラインで解除し、「生成履歴を開く」を選択します。24 時間以内の 10 件まで復元できます。期限切れの暗号文は次回の履歴アクセス時に削除されます。手動でも消去できます。CLI は履歴を保存しません。
- ログイン項目の「パスワード・パスフレーズ・PIN の設定」または `keytomo generate --help` から生成条件を確認できます。CLI は平文で出力するため、記録される端末では使用しないでください。
- カスタムフィールドにテキスト、非表示テキスト、チェックボックス、タグを追加できます。タグはロック解除後に表示されます。1Password からのテキストタグも検索できます。
- カスタムフィールドに見出しや関連項目を追加できます。リンク先では参照元も確認できます。見出しは解除後に表示されるため、秘密情報は入力しないでください。リンクは同じ保管庫内の移動専用で、アクセス権は付与しません。
- `tag:"仕事/プロジェクト A" type:login is:favorite` で絞り込めます。親タグは子タグを含みます。`title:`、`user:`、`has:file` と種類 `note`、`card`、`identity`、`ssh` も使えます。
- 開発版では設定の「ログインの安全設定」または `keytomo review --options` で、保存済みサイトに対応する[公式ガイド](docs/sign-in-options.md)を端末内で検索できます。別の端末で設定済みかどうかは判定できません。
- 「注意」と `keytomo review` は HTTP URL とカードの有効期限を端末内で確認します。[チームのデモ](docs/team-audit.md)は架空データ専用です。既存のストア版には含まれていません。

## 手元で試す

Node.js 24.2 以上があれば、Cloudflare や Bitwarden のアカウントがなくても試せます。この非公開リポジトリへの読み取り権限が必要です。

```sh
git clone --branch rewrite --single-branch https://github.com/leeguooooo/bitwarden-use-server.git keytomo
cd keytomo
npm run dev
```

1. 端末に表示された URL を開き、言語を日本語に切り替えます。
2. テスト用のメールアドレス、14 文字以上のマスターパスワード、端末に表示された初期設定用ワンタイムコードを入力します。
3. 同じサイトのログイン項目を 2 件作り、⌘ K または Ctrl K でユーザー名を検索してみてください。Esc でロックできます。

このサーバーはローカル接続専用です。**プロセスを終了すると全データが消えます。** 残したい場合は停止する前に暗号化バックアップを作成してください。

## CLI をインストールする

macOS または Linux の空のディレクトリで、リポジトリにアクセスできる GitHub CLI を使います。下の手順は配布ファイルのチェックサムを照合します。独立した署名検証は含みません。

```sh
(
set -e
repo=leeguooooo/bitwarden-use-server
version=v0.3.1-preview.1
gh release download "$version" --repo "$repo" --pattern 'install.sh*'
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum -c install.sh.sha256
else
  shasum -a 256 -c install.sh.sha256
fi
sh install.sh "$version"
"$HOME/.local/bin/keytomo" --lang ja setup
)
```

実行ファイルは `~/.local/bin/keytomo` です。既存の `bwu` は上書きしません。ソースから使う場合は別の端末でリポジトリを開き、`./bin/keytomo --lang ja setup` を実行します。`./bin/bwu` と `./bin/keytuft` も使えます。

## 接続先を選ぶ

| 選択 | 目的 | 手順 |
| --- | --- | --- |
| 1 | ローカルで試す、または既存の KeyTomo に接続する | サーバーのルート URL を入力してログインします。新規の場合は初期設定を行います。 |
| 2 | Cloudflare に新しく設置する | アカウントがなければ[登録](https://dash.cloudflare.com/sign-up)し、Workers & Pages で workers.dev のサブドメインを設定します。Wrangler 4.151.3 以上を用意し、確認後に `deploy` と入力します。認証後、複数のアカウントがある場合は対象を選びます。 |
| 3 | 既存の Bitwarden や Vaultwarden を使い続ける | 別途インストールした [bitwarden-use](https://github.com/leeguooooo/bitwarden-use) に専用プロファイルを作成します。データは元のサービスに残ります。 |

選択肢 2 は公開 URL の Worker、D1、通知用の Durable Object を使います。無料枠はアカウント内で共有されます。プランは変更しません。既存の有料プランでは料金が発生する場合があります。導入後は `keytomo server doctor` で状態を確認し、[デプロイ設定](CLOUD.md)と[保管庫](BACKUP.md)を別々にバックアップしてください。

## パスワードの移行

Web の「インポート」または設定後の `keytomo import ./sample.csv --preview` で件数とスキップ理由を確認できます。Apple パスワード、Chrome、Edge、Firefox の CSV、1Password の CSV と未暗号化の 1PUX v3、Bitwarden の個人用 JSON に対応しています。開発版では 1PUX 文書とセクションから参照される添付ファイルを各 1 MiB まで取り込めます。パスキーや検証できない添付ファイルがある場合は項目全体をスキップします。書き込むには `--preview` を外し、内容を確認して `import` と入力します。元の保管庫は残し、確認後は平文ファイルを安全に削除してください。

## Bitwarden との接続と移行

- **直接接続**。先に KeyTomo で所有者のアカウントを作成します。Bitwarden 側でセルフホストを選び、末尾に `/api` を付けずに HTTPS のルート URL を指定します。組織の共有機能には対応していません。
- **インポート**。`keytomo import ./sample.json` で、暗号化されていない個人用エクスポートの取り込み内容を確認します。フォルダーのパスを暗号化されたカスタムフィールドに残すには `--map-folders` を追加します。平文ファイルを Git やクラウドストレージに置かないでください。パスキーを含む項目はスキップされます。
- **開発版での添付ファイル復元**。サーバーとデータベースを先に更新してください。復元と複製では、項目と添付ファイルを一緒に保存します。中断後は同期して[再度プレビュー](BACKUP.md)してください。
- **復元**。`keytomo backup ./backup.json` で専用のパスワードを使ってバックアップを作成します。復元先の保管庫を初期化し、`keytomo restore ./backup.json` で件数を確認してから実行します。マスターパスワードを忘れた場合、元の保管庫を開くことはできません。

## 添付ファイル

開発版のローカルテストでは、添付ファイルが2件ある復元済みのログイン項目を Bitwarden CLI 2026.11.2 と bitwarden-use 0.12.9 で編集できました。旧 CLI ではファイルの送受信も確認しました。公式 CLI でのダウンロードには Premium が必要でした。[検証範囲](docs/verification.md)

CLI 0.2.2 プレビュー版またはこのブランチを使います。`keytomo list` で項目 ID を調べ、下の一覧コマンドで添付ファイル ID を確認してください。ダウンロード先には非公開の新しいパスを指定してください。ファイルは平文で保存されます。`remove` と入力して削除すると元に戻せません。Bitwarden 公式 CLI でのダウンロードには Premium が必要です。

```sh
keytomo attachment upload ITEM_ID ./sample.bin
keytomo attachment list ITEM_ID
keytomo attachment download ITEM_ID FILE_ID ./saved.bin
keytomo attachment remove ITEM_ID FILE_ID
```

[使い切りの復旧ファイル](docs/account-recovery-design.md)は、開発版のローカルテスト専用です。公開サーバーでは使えません。[暗号化バックアップ](BACKUP.md)を別途保管してください。復旧ファイルをサポートや AI に送信しないでください。

### オフラインでの編集

信頼できる端末で[オフライン表示](OFFLINE.md)を有効にしてください。開発版では既存の項目の変更を暗号化し、読み取り専用のスナップショットとは別に下書きとして保持できます。オンラインでログインし直して設定から確認し、競合ごとに残す内容を選択します。自動送信はありません。

## 各端末で試す

[プレビュー版](https://github.com/leeguooooo/bitwarden-use-server/releases/tag/v0.3.1-preview.1)には署名・公証済みの Apple Silicon 版 macOS アプリ、Android ARM64 版、ブラウザー拡張機能が含まれます。拡張機能は keytomo-extension.zip を展開し、Chrome、Edge、Brave の開発者モードで読み込みます。Firefox の一時インストール用には `npm run firefox` を実行します。[Safari 版](EXTENSION.md) は開発中で、実機での確認が必要です。入力するアカウントは自分で選択し、フォームの送信も自分で行います。

[iPhone 開発用 IPA](https://github.com/leeguooooo/bitwarden-use-server/releases/tag/v0.2.0-ios.1) は未署名です。実機にインストールするには、アプリ本体と自動入力拡張の両方に開発用の署名とプロビジョニングプロファイルが必要です。

Android ARM64 には[修正版 APK](https://github.com/leeguooooo/bitwarden-use-server/releases/tag/v0.3.1-preview.1)を使ってください。旧版 0.2.1 では Android 15 エミュレーターで自動入力のキャンセルと確認後の入力を再試行時に検証しました。Android 16 の Xiaomi 実機では初回の要求がタイムアウトしました。再試行でアプリの署名確認、キャンセル、候補の絞り込み、確認後のユーザー名とパスワードの入力を検証しました。生体認証とパスキーは実機で未検証です。端末内のパスキーは同期やバックアップの対象外です。別のログイン手段を残してください。
