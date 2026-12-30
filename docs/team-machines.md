# KeyTomo · 定时任务 · Scheduled tasks · 定期タスク

[中文](#中文) · [English](#english) · [日本語](#日本語)

## 中文

**开发预览。只在获得授权的隔离测试环境中使用合成数据。** 例如，让一台可信电脑定期检查测试连接。所有者预先选定程序、参数、变量、次数和期限，之后由你自己的调度器调用。KeyTomo 不安装定时器。若每次都需要人批准，使用[一次性任务](team-tasks.md)。

### 签发与运行

1. 先备份，使用同版本的 CLI、Worker 和数据库结构。在可信的 macOS 或 Linux 主机上使用所有者的本机测试配置。执行 `keytomo team list`，核对完整的小写资源和成员 UUID、项目及环境。成员必须有效且对该变量没有直接或组读取权限。访客还需有效的担保人和期限。
2. 将以下占位符换成测试 ID 和已审核原生程序的绝对路径。示例有效 60 分钟，最多接手 3 次。操作名以小写英文字母开头，只含小写字母、数字或短横线，最多 48 位。有效期 1–43,200 分钟，次数 1–100。操作名和项目等元数据服务端可见，路径和固定参数会留在本机，均不得包含秘密。

```sh
keytomo machine issue RESOURCE_ID MEMBER_ID check-status 60 3 -- /absolute/path/to/trusted-checker
keytomo machine list
```

3. 交互登录，按提示输入逗号分隔的变量名，最多 64 个，名称需唯一。仅有一个变量时可直接回车。核对作用范围、截止时间、字段数和程序的可信 SHA-256 摘要，60 秒内输入屏幕上的随机确认码。签发时不运行程序。记录返回的授权 ID。
4. 由同一主机、同一操作系统用户使用相同的私有配置。调度器仅需下列命令。先手动运行一次会消耗一次接手额度。无需传主密码、成员链接或机器凭据，不接受额外参数。

```sh
keytomo machine run GRANT_ID
```

**持有机器凭据的人可以取得所选变量的明文。** 凭据不解锁整个库。保护 `~/.bwu-next/profile.json` 和 `~/.bwu-next/machine-GRANT_ID/credential.json`，文件权限 0600，授权目录 0700。后者保存令牌、密钥和程序绑定，切勿同步、上传、提交或打印。只用固定参数的可信原生程序，不用脚本、通用解释器或记录输入的工具。程序从标准输入读取 UTF-8 JSON 对象，工作目录为根目录，环境受限，标准输出和错误被丢弃。超时为 30 秒。进程没有沙箱，仍可能联网、写文件或泄露明文。

### 查状态、换发与撤销

```sh
keytomo machine history GRANT_ID
keytomo machine rotate GRANT_ID 60 3 -- /absolute/path/to/trusted-checker
```

需要终止授权时，运行 `keytomo machine revoke GRANT_ID` 并输入 `revoke`。管理命令需要所有者在线登录。网页「管理 → 团队访问 → 定时任务」可查看最近最多 200 项授权和每项最多 100 次执行，核对剩余次数、成员、担保人和截止时间，并明确确认撤销。签发、换发和运行只在 CLI 完成。每个库最多同时有 100 项有效、执行中或结果未知的授权。

- 程序、参数、字段或变量版本变化时，先停调度，核实没有待确认执行，再换发。成员、资源和操作名保持不变。换发成功会撤销旧授权，须把调度器改为新 ID。已撤销的授权需重新签发。换发机器凭据不会修改来源系统的密钥。
- 成员或担保人失效、资源版本变化、新增读取权限、过期或用尽次数都会阻止后续接手。重置全部访问、改主密码、变更两步验证或退出所有会话会撤销机器授权。撤销不会收回已交付的值，也不能保证停止已启动的程序。核对服务端已撤销后再清理对应私有目录。怀疑泄露时还应在来源系统轮换变量。

### 中断时先看哪一步

启用限流后，`claim`、`start`、`finish` 按操作和来源 IP 分别计数。接手成功只扣一次额度并返回确认，不交付密文。`start` 会复查授权、版本、有效期及成员和担保人资格，通过才交付所选字段的密文。**一旦允许启动，即使程序后来未启动或执行失败，也应按机器可能已读取明文处理。** CLI 从发起启动请求到完成本机复核必须少于 5 秒。`finish` 只记录结果。


| 观察结果 | 应对 |
|---|---|
| 接手 `claim` 明确返回 429 或 409 | 本次未取得密文，不扣次数。客户端正常清除本次占位后，429 等待限流解除，409 先检查权限、版本、额度和并发占用。确认条件恢复后可稍后尝试。此规则仅适用于接手阶段。 |
| 已接手，显示未启动、成功或失败 | 接手就扣一次。20 秒内需获得启动许可。未启动也不退次数。成功只表示程序正常退出且回执已记录，失败也可能已产生业务效果。去目标服务核对。 |
| 进程中断、响应丢失、结果未知，或本机仍有 `pending` | 暂停调度，不自动重跑，不删除占位文件。接手后 60 秒仍无最终回执时服务端显示未知。查授权、执行历史和目标系统，确认是否已执行。仍需运行时，核对后换发并更新调度器 ID。 |
| 签发、换发或撤销结果未确认 | 保留文件，用 `machine list` 对照确认时的授权 ID 及新旧状态。核实前不要重复提交。 |

## English

**Development preview. Use only synthetic data in an isolated environment you are authorized to manage.** For a recurring test, the owner pins the helper, arguments, fields, expiry and run budget. Bring your own scheduler. For approval before every run, use [one-time tasks](team-tasks.md).

### Issue and run

1. Back up first. Use matching CLI, Worker and schema versions. On a trusted Mac or Linux host, configure the test owner profile. Run `keytomo team list` and verify the full lowercase resource and member UUIDs, project and environment. Choose an active member with no direct or group read access to the variable. Guests need a valid sponsor and an unexpired membership.
2. Replace the IDs and absolute native helper path below. This example allows three claims in 60 minutes. The action starts with a lowercase letter and uses up to 48 lowercase letters, digits or hyphens. Allow 1–43,200 minutes and 1–100 claims. Keep secrets out of server-visible labels, local paths and fixed arguments.

```sh
keytomo machine issue RESOURCE_ID MEMBER_ID check-status 60 3 -- /absolute/path/to/trusted-checker
keytomo machine list
```

3. Sign in interactively. At the prompt select up to 64 unique field names, separated by commas. A blank answer works only for a single field. Verify the scope, expiry, field count and trusted SHA-256 digest. Enter the displayed random code within 60 seconds. Issuing a grant does not run the program. Keep the grant ID.
4. Use the same machine, OS user and private profile. Schedule only the command below. A manual test also consumes a claim. The run needs no master password, member link, credential argument or extra parameters.

```sh
keytomo machine run GRANT_ID
```

**Anyone holding the machine credential can obtain the selected plaintext.** It cannot unlock the whole vault. Protect `~/.bwu-next/profile.json` and `~/.bwu-next/machine-GRANT_ID/credential.json` with mode 0600 and the grant directory with 0700. The credential contains a token, key and program binding. Never sync, upload, commit or print it. Use a reviewed native executable with fixed arguments. Avoid scripts, general interpreters and programs that log input. The helper reads a UTF-8 JSON object on stdin, starts in the root directory with a limited environment and has a 30-second timeout. Standard output and error are discarded. The helper is not sandboxed and can still write files, use the network or disclose plaintext.

### Check, rotate or revoke

```sh
keytomo machine history GRANT_ID
keytomo machine rotate GRANT_ID 60 3 -- /absolute/path/to/trusted-checker
```

To end access instead, run `keytomo machine revoke GRANT_ID` and confirm with `revoke`. Management commands require an online owner login. In Settings → Team access → Scheduled tasks, check up to 200 recent grants and 100 runs per grant. Review remaining uses, the member, sponsor and expiry, or confirm revocation. Issue, rotate and run are CLI operations. Up to 100 grants per vault can be active, running or unresolved at once.

- Pause the scheduler and reconcile outstanding runs before changing programs, arguments, selected fields or variable versions. Rotation retains the member, resource and action, revokes the previous grant on success and returns a new ID. Update the scheduler. A revoked grant requires a new issuance. Rotating this credential does not rotate the underlying secret.
- Inactive members or sponsors, a changed resource version, new read access, expiration or an exhausted budget block further claims. Resetting access, changing the master password or MFA, or signing out all sessions revokes machine grants. Revocation cannot retrieve delivered values or guarantee a running process stops. Verify revocation before removing the matching local directory. Rotate the actual secret at its source if exposure is suspected.

### If a run is interrupted

When rate limiting is configured, each of `claim`, `start` and `finish` has a separate counter per source IP. A successful claim debits one use and returns an acknowledgement only. Start rechecks the grant, version, expiry, membership and sponsorship before returning the selected ciphertext. **After start authorization, treat the machine as potentially having read the plaintext, even if the helper never launches or fails.** The CLI requires less than five seconds from the start request through local revalidation. Finish records the outcome only.


| Observation | Action |
|---|---|
| Explicit 429 or 409 at `claim` | No ciphertext or debit for this claim. Once the local reservation clears, wait out a 429. For a 409, check eligibility, version, budget and any in-flight run. A later attempt is possible once conditions permit. This applies only to a confirmed claim refusal. |
| Claimed, then stopped, succeeded or failed | A claim spends one use. Start authorization must arrive within 20 seconds of claiming. Even a stopped run costs a use. Success means a clean helper exit with a recorded receipt. A failure can still have side effects. Verify the target service. |
| Crash, missing reply, unknown outcome or local `pending` | Pause scheduling. Never automatically replay or remove the marker. After 60 seconds without a final receipt, the server marks the run unknown. Reconcile grant status, history and the target service. If further work is appropriate, rotate and update the scheduled ID. |
| Unconfirmed issuance, rotation or revocation | Keep local files. Match the reviewed ID against `machine list` and check both old and new grants before taking further action. |

## 日本語

**開発プレビューです。管理権限のある隔離環境で、架空のデータだけを使用してください。** 所有者は実行するプログラム、引数、変数、有効期限、回数を事前に指定します。定期実行にはご自身のスケジューラーを使います。毎回承認する場合は[一度限りのタスク](team-tasks.md)を使用してください。

### 発行と実行

1. バックアップを取り、同じ版の CLI、Worker、データベース定義を使用します。信頼できる Mac または Linux 端末でテスト用所有者の設定を用意します。`keytomo team list` でリソースとメンバーの完全な小文字 UUID、プロジェクト、環境を確認します。対象の変数に直接またはグループ経由の閲覧権限がない有効なメンバーを選びます。ゲストには有効な保証人と期限内のメンバー資格が必要です。
2. 以下の ID とネイティブ実行ファイルの絶対パスを置き換えます。例では 60 分間に 3 回まで受け取れます。操作名は英小文字で始まり、英小文字、数字、ハイフンで 48 文字以内です。有効期間は 1～43,200 分、回数は 1～100 回です。サーバーに見える名称、ローカルパス、固定引数に秘密情報を含めないでください。

```sh
keytomo machine issue RESOURCE_ID MEMBER_ID check-status 60 3 -- /absolute/path/to/trusted-checker
keytomo machine list
```

3. 対話形式でログインし、重複のない変数名をカンマ区切りで最大 64 個入力します。変数が 1 個の場合だけ空欄で進めます。対象、期限、変数の数、信頼できる配布元の SHA-256 と一致することを確認し、60 秒以内に画面の確認コードを入力します。発行時には実行されません。許可 ID を控えてください。
4. 同じ端末、同じ OS ユーザー、同じ非公開設定で、次のコマンドだけをスケジューラーに登録します。手動テストも 1 回分を消費します。マスターパスワード、メンバーリンク、認証情報や追加の引数を渡す必要はありません。

```sh
keytomo machine run GRANT_ID
```

**マシン認証情報の保持者は、選択した変数の平文を取得できます。** 保管庫全体のロックは解除できません。`~/.bwu-next/profile.json` と `~/.bwu-next/machine-GRANT_ID/credential.json` は 0600、許可ディレクトリは 0700 に設定します。認証情報にはトークン、鍵、プログラムの設定が入っています。同期、送信、コミット、表示を避けてください。審査済みのネイティブプログラムと固定引数を使用し、スクリプト、汎用インタープリター、入力を記録するプログラムを避けます。プログラムはルートディレクトリで起動し、制限された環境で UTF-8 JSON オブジェクトを標準入力から読み取ります。標準出力と標準エラーは破棄されます。タイムアウトは 30 秒です。サンドボックスはなく、通信やファイルへの書き込み、平文の漏えいは起こり得ます。

### 確認・再発行・取り消し

```sh
keytomo machine history GRANT_ID
keytomo machine rotate GRANT_ID 60 3 -- /absolute/path/to/trusted-checker
```

許可を終了する場合は `keytomo machine revoke GRANT_ID` を実行し、`revoke` と入力します。管理操作には所有者のオンラインログインが必要です。「設定 → チームアクセス → 定期タスク」で最新の許可を最大 200 件、各履歴を最大 100 件表示できます。残り回数、メンバー、保証人、期限を確認し、取り消しを確定できます。発行、再発行、実行は CLI で行います。保管庫ごとに有効、実行中、結果不明の許可は合計 100 件までです。

- プログラム、引数、変数の選択やバージョンが変わったら、スケジュールを止め、処理中の実行を確認してから再発行します。メンバー、リソース、操作名は維持され、成功時に旧許可が無効になります。スケジューラーを新しい ID に更新してください。取り消し済みの場合は新規発行します。元の秘密情報は別途更新が必要です。
- メンバーや保証人の失効、リソースのバージョン変更、閲覧権限の追加、期限切れ、回数切れで新たな受け取りはできません。アクセスのリセット、マスターパスワードや二段階認証の変更、全セッションの終了でマシンの許可は取り消されます。受け渡し済みの値は回収できず、開始済みの処理も停止できるとは限りません。取り消しを確認してから対応するローカルディレクトリを整理し、漏えいの疑いがあれば発行元で秘密情報も更新します。

### 中断時の確認

レート制限を設定すると、`claim`、`start`、`finish` の各操作を送信元 IP ごとに別々に集計します。`claim` 成功時は 1 回分を消費し、確認応答のみを返します。`start` で許可、バージョン、期限、メンバーと保証人の資格を再確認し、許可された場合だけ対象の暗号文を渡します。**起動許可後は、プログラムが未起動や失敗でも、端末が平文を読み取った可能性があります。** CLI は起動要求からローカルの再確認までが 5 秒未満の場合のみ起動します。`finish` は結果だけを記録します。


| 状況 | 対応 |
|---|---|
| `claim` が明示的に 429 または 409 で拒否された | 今回の暗号文の受け渡しと回数消費はありません。ローカルの予約が解除されたら、429 は制限の解除を待ち、409 は権限、バージョン、残り回数、実行中の処理を確認します。条件が整えば後で再試行できます。受け取り段階の明示的な拒否だけが対象です。 |
| 受け取り後に未起動、成功または失敗 | 受け取りで 1 回分を消費し、20 秒以内に起動許可が必要です。未起動でも回数は戻りません。成功はプログラムの正常終了と結果記録を示します。失敗しても処理が行われた可能性があるため、対象サービスを確認します。 |
| 異常終了、応答なし、結果不明、またはローカルに `pending` が残っている | スケジュールを止め、自動再実行やマーカーの削除を避けてください。最終応答がないまま 60 秒経つと結果不明になります。許可、履歴、対象サービスを照合し、継続する場合は再発行してスケジューラーの ID を更新します。 |
| 発行、再発行、取り消しの結果が未確認 | ファイルを保持し、確認時の許可 ID と `machine list` を照合します。新旧の許可の状態を確認するまで再送しないでください。 |
