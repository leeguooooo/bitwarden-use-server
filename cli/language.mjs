// Keep command names, machine-readable IDs and confirmation tokens stable across languages.
export function language(env, override) {
  const requested = override ?? env.KEYTOMO_LANG ?? (env.LC_ALL || env.LC_MESSAGES || env.LANG || 'en')
  const base = requested.toLowerCase().split(/[-_.@]/)[0]
  if (['zh', 'en', 'ja'].includes(base)) return base
  if (override !== undefined || env.KEYTOMO_LANG)
    throw Error('Unsupported language. Use --lang en, ja or zh-CN.')
  return 'en'
}

const messages = {
  cfFailed: [
    'Wrangler {0} 失败，请检查权限、子域名和额度。',
    'Wrangler {0} failed. Check permissions, subdomain and quota.',
    'Wrangler {0} 失敗。権限、サブドメイン、割り当てを確認してください。',
  ],
  cfError: [
    '请检查部署状态、文件权限和 Wrangler 输出',
    'Check deployment state, file permissions and Wrangler output.',
    'デプロイ状態、権限と Wrangler 出力を確認してください。',
  ],
  cfWrangler: [
    '需要安装 Wrangler 4.151.3 或更新版本。',
    'Install Wrangler 4.151.3 or later.',
    'Wrangler 4.151.3 以降をインストールしてください。',
  ],
  cfMultiple: [
    '多个账户，请用 --account 指定账户 ID。',
    'Multiple accounts. Specify --account ID.',
    '複数のアカウントがあります。--account ID を指定してください。',
  ],
  cfSelect: ['选择账户编号：', 'Choose an account number: ', 'アカウント番号を選択：'],
  cfProbe: [
    '已提交部署，但尚未确认新版本。请检查域名、网络和 Worker 部署状态。',
    'Deployment submitted. The new version is unconfirmed. Check the hostname, network and Worker deployment.',
    'デプロイを送信しましたが、新バージョンを確認できません。ドメイン、ネットワーク、Worker の状態を確認してください。',
  ],
  cfInvalid: ['账户 ID 格式无效', 'Invalid Cloudflare account ID.', 'アカウント ID が無効です。'],
  cfTarget: ['升级目标不完整', 'Incomplete upgrade target.', '更新先の指定が不完全です。'],
  cfLogin: [
    '没有 Cloudflare 账号可先在 https://dash.cloudflare.com/sign-up 注册，然后完成浏览器授权。',
    'New to Cloudflare? Register at https://dash.cloudflare.com/sign-up and authorize in your browser.',
    'アカウントがない場合は https://dash.cloudflare.com/sign-up で登録しブラウザ認証してください。',
  ],
  cfNoAccount: [
    '未找到可用的 Cloudflare 账户',
    'No Cloudflare account available.',
    '利用できる Cloudflare アカウントがありません。',
  ],
  cfDenied: [
    '账户未授权或选择无效',
    'Account not authorized or invalid selection.',
    'アカウントが未承認か選択が無効です。',
  ],
  cfNotFound: ['找不到升级目标', 'Deployment not found.', '更新先が見つかりません。'],
  cfRestore: [
    '部署状态不完整，请恢复原始备份',
    'Incomplete deployment state. Restore the original backup.',
    'デプロイ情報が不完全です。元のバックアップを復元してください。',
  ],
  cfBadState: ['部署状态无效', 'Invalid deployment state.', 'デプロイ情報が無効です。'],
  cfMismatch: [
    '升级目标不匹配',
    'Deployment does not match the selected server.',
    'デプロイ情報が選択したサーバーと一致しません。',
  ],
  cfMissingKey: [
    '密钥文件缺失，请恢复备份，不能重新生成 PEPPER',
    'Restore your original PEPPER from backup. It cannot be regenerated.',
    'PEPPER がありません。再生成せずバックアップから復元してください。',
  ],
  cfBadKey: ['密钥文件无效', 'Invalid secrets file.', 'シークレットファイルが無効です。'],
  cfDB: [
    'D1 实例缺失或 ID 不匹配，已停止部署',
    'D1 database missing or ID mismatch. Deployment stopped.',
    'D1 がないか ID が一致しないため停止しました。',
  ],
  cfDomain: [
    '请在 Cloudflare 控制台启用 workers.dev 子域名后重试',
    'Enable the workers.dev subdomain in Cloudflare and retry.',
    'Cloudflare で workers.dev を有効にして再試行してください。',
  ],
  cfHost: ['部署后域名不匹配', 'Unexpected deployment hostname.', 'デプロイ先のホスト名が一致しません。'],
  cfNotReady: [
    '服务未初始化，停止升级',
    'Upgrade stopped. Service is not initialized.',
    '未初期化のため更新を停止しました。',
  ],
  cfPlan: [
    '离线预览 · Worker、静态页面、D1 和 SQLite Durable Object，不开通 R2 或更改套餐。',
    'Offline plan: Worker, static assets, D1 database and SQLite Durable Object. No R2 or plan change.',
    'オフライン計画：Worker、静的ファイル、D1、SQLite Durable Object。R2 もプラン変更もありません。',
  ],
  cfReady: ['服务已响应', 'Service online', 'サービス稼働中'],
  cfSetup: [
    '初始化码在本机文件的 SETUP 字段，勿分享文件：',
    'Read SETUP locally. Do not share this file:',
    'ローカルで SETUP を確認してください。ファイルの共有は禁止です：',
  ],
  linkUnavailable: ['条目或关联不可用，请重新核对当前库和 ID。','Item or link unavailable. Check the vault and current IDs.','項目またはリンクが利用できません。保管庫と ID を確認してください。'],
  linkExists: ['关联已存在。','Link already exists.','リンクが既にあります。'],
  linkLimit: ['字段已满，请先移除一个字段。','Remove a field before adding another.','フィールド数が上限です。'],
  linkAdd: ['输入 add 确认添加关联','Enter add to link these items','追加するには add と入力'],
  linkRemove: ['将移除 {0} 个关联，保留两个条目。输入 remove 确认','Remove {0} links and keep both items. Enter remove to confirm','両方の項目を残し、リンクを {0} 件削除します。remove と入力'],
  linkDone: ['关联已更新。','Item links updated.','関連項目を更新しました。'],
  referenceHelp: [
    '模板示例 {{kt://<UUID>/password}}。默认只校验。明文输出需要 --reveal 和交互确认。',
    'Template example {{kt://<UUID>/password}}. Checks only by default. Plaintext requires --reveal and interactive approval.',
    'テンプレート例 {{kt://<UUID>/password}}。通常は確認のみです。平文出力には --reveal と対話での承認が必要です。',
  ],
  referenceTemplate: [
    '请检查引用语法并使用不超过 64 KiB 的本地 UTF-8 普通文件，最多 64 处引用。',
    'Check the references and use a local UTF-8 regular file up to 64 KiB with up to 64 references.',
    '参照の構文を確認してください。ローカルの UTF-8 通常ファイルは 64 KiB、参照は 64 件までです。',
  ],
  referenceUnavailable: [
    '无法唯一读取全部字段。请检查个人库条目 ID、字段、权限及输出大小。',
    'Cannot uniquely resolve all fields. Check personal item IDs, fields, access and output size.',
    'すべての項目を一意に取得できません。個人用項目の ID、フィールド、権限、出力サイズを確認してください。',
  ],
  referenceChecked: [
    '已校验 {0} 处引用。未输出明文。',
    'Verified {0} references. No plaintext was written.',
    '{0} 件の参照を確認しました。平文は出力していません。',
  ],
  referenceTerminal: ['本终端，可能被录屏或记录', 'This terminal, which may be recorded', 'この端末。記録される可能性があります'],
  referenceRedirect: [
    '已重定向，无法确认接收文件或程序。请核对接收方。',
    'Redirected. The file or receiving program cannot be verified. Check the recipient.',
    'リダイレクト先のファイルやプログラムを確認できません。受け取り先を確認してください。',
  ],
  referenceConfirm: [
    '将向标准输出写入以下字段的明文。field[n] 是从 1 开始的自定义字段位置。\n{0}\n输出去向　{1}\n仅本次允许，请在 60 秒内输入 {2}（隐藏输入）',
    'These fields will be written to stdout in plain text. field[n] is the one-based custom field position.\n{0}\nDestination  {1}\nTo allow this once, enter {2} within 60 seconds (hidden input)',
    '次の値を標準出力に平文で書き込みます。field[n] は 1 から数えたカスタムフィールドの位置です。\n{0}\n出力先　{1}\n今回のみ許可するには 60 秒以内に {2} を入力してください（非表示）',
  ],
  referenceUnsafe: [
    '内容含有不适合在终端显示的控制字符，已取消。',
    'Canceled because the output contains unsafe terminal controls.',
    '端末に表示できない制御文字が含まれているため中止しました。',
  ],
  referenceOutput: [
    '写入失败，接收方可能已收到部分明文。请先核对。',
    'Write failed. Check the recipient for partial plaintext before retrying.',
    '出力に失敗しました。再試行の前に、受け取り先に平文の一部が残っていないか確認してください。',
  ],
  taskServer: ['独立核对并输入服务根地址（不含末尾斜杠）','Expected server origin without a trailing slash','確認済みのサーバーのアドレス（末尾のスラッシュなし）'],
  taskLink: ['输入成员邀请链接（隐藏输入，不保存）','Member invitation link (hidden, never saved)','招待リンクを入力（非表示、保存しません）'],
  taskRequestConfirm: ['申请一次操作，仍需所有者在本机批准。输入 request 确认','Type request to submit once. The owner still needs to approve locally.','所有者による端末での承認が必要です。申請するには request と入力'],
  taskSubmitted: ['申请已提交，等待所有者批准 {0}','Request submitted. Awaiting owner approval {0}','申請しました。所有者の承認待ちです {0}'],
  taskNames: [
    '输入要交给程序的变量名，逗号分隔。仅有一个变量时可留空。名称仅保存在本机，请勿输入值。',
    'Variable names, comma-separated. Leave blank only for a single variable. Names are saved locally. Never enter values.',
    '変数名をカンマで区切って入力。変数が 1 つの場合のみ空欄可。名前だけを端末に保存します。値は入力しないでください。',
  ],
  taskBindConfirm: [
    '{0} 请核对可信程序与摘要。输入 bind 保存本机规则，此步不运行程序。',
    '{0} Check the trusted program and digest. Type bind to save the local rule without running it.',
    '{0} プログラムとハッシュを確認し、bind と入力して端末に保存します。実行はしません。',
  ],
  taskBound: ['已绑定本机程序 {0}', 'Local helper bound for task {0}', '端末のプログラムを登録しました {0}'],
  machineHelp: [
    '定时授权仅用于合成数据。有效期 1–43200 分钟，限 1–100 次。程序使用绝对路径，固定参数禁止包含秘密。run 只执行一次，不负责调度。',
    'Scheduled grants are for synthetic data only. Use 1–43200 minutes, 1–100 runs and an absolute program path. Never put secrets in arguments. Each run invokes once without scheduling.',
    '定期実行の許可はテストデータ専用です。期限は 1～43200 分、上限は 1～100 回です。プログラムは絶対パスで指定し、引数に秘密を含めないでください。run は 1 回だけ実行し、予約は行いません。',
  ],
  machineId: ['授权 ID {0}', 'Grant ID {0}', '許可 ID {0}'],
  machineRunId: ['执行记录 ID {0}', 'Run ID {0}', '実行 ID {0}'],
  machineCount: ['已使用 {0}/{1} 次', 'Used {0}/{1}', '使用回数 {0}/{1}'],
  machineActive: ['有效', 'Active', '有効'],
  machineRevoked: ['已撤销', 'Revoked', '取り消し済み'],
  machineExpired: ['已过期', 'Expired', '期限切れ'],
  machineInvalid: ['已失效', 'Invalid', '無効'],
  machineExhausted: ['次数已用完', 'Limit reached', '上限到達'],
  machineRunning: ['运行中', 'Running', '実行中'],
  machineUncertain: ['结果未知，禁止重试', 'Outcome unknown. Do not retry.', '結果不明。再試行禁止'],
  machineClaimed: ['已领取', 'Claimed', '受け付け済み'],
  machineStarted: ['已开始', 'Started', '開始済み'],
  machineNotStarted: ['启动前停止', 'Stopped before launch', '起動前に停止'],
  machineSucceeded: ['成功', 'Succeeded', '成功'],
  machineFailure: ['失败', 'Failed', '失敗'],
  machineClaimedAt: ['领取于 {0}', 'Claimed {0}', '受付 {0}'],
  machineStartedAt: ['开始于 {0}', 'Started {0}', '開始 {0}'],
  machineFinishedAt: ['结束于 {0}', 'Finished {0}', '終了 {0}'],
  machineEmpty: ['没有定时授权。', 'No scheduled grants.', '定期実行の許可はありません。'],
  machineEmptyRuns: ['未查到执行记录。', 'No recorded runs.', '実行記録はありません。'],
  machineListError: [
    '无法完整核对授权或执行记录。未执行操作。',
    'Could not verify the complete grant or run list. No action was taken.',
    '許可または実行履歴を確認できなかったため、操作を行いませんでした。',
  ],
  machineConfirmRevoke: [
    '撤销后不能再使用此授权。已经启动的程序可能仍会继续运行。输入 revoke 确认（隐藏输入）',
    'Revoking blocks future use. A program already started may continue running. Type revoke to confirm (hidden)',
    '取り消すと以降は使用できません。起動済みのプログラムは実行を続ける場合があります。確認のため revoke と入力（非表示）',
  ],
  machineRevokeDone: ['已撤销授权 {0}。', 'Revoked grant {0}.', '許可 {0} を取り消しました。'],
  machineWriteUnknown: [
    '撤销结果未确认。请用 keytomo machine list 核对状态，不要自动重试。',
    'Revocation unconfirmed. Check keytomo machine list. Do not retry automatically.',
    '取り消し結果を確認できません。keytomo machine list で確認し、自動で再試行しないでください。',
  ],
  machineIssued: ['已创建定时授权 {0}。', 'Issued scheduled grant {0}.', '定期実行の許可 {0} を作成しました。'],
  machineRotated: ['已换发定时授权。新 ID {0}，请更新定时器。', 'Grant rotated. Update the scheduler to use {0}.', '再発行しました。スケジューラーの ID を {0} に変更してください。'],
  machineCompleted: ['程序已执行一次，授权 ID {0}。', 'Program ran once for grant {0}.', '許可 {0} でプログラムを 1 回実行しました。'],
  machineDenied: [
    '定时授权不可用。请核对成员、资源版本、授权状态和本机策略。',
    'Scheduled grant unavailable. Check membership, resource version, grant status and local policy.',
    '定期実行を許可できません。メンバー、リソースのバージョン、許可状態、ローカルポリシーを確認してください。',
  ],
  machineUnknown: [
    '操作或执行结果未知。请核对授权、执行记录和目标服务，禁止重试。',
    'Operation or execution outcome unknown. Check grants, run history and the target service. Do not retry.',
    '操作または実行の結果が不明です。許可、実行履歴、対象サービスを確認してください。再試行は禁止です。',
  ],
  machineFailed: [
    '本机程序失败。请核对执行记录和目标服务，不要自动重试。',
    'The local program failed. Check run history and the target service. Do not retry automatically.',
    'ローカルプログラムが失敗しました。実行履歴と対象サービスを確認し、自動で再試行しないでください。',
  ],
  machineStopped: [
    '本次调用在启动程序前停止。请核对记录和剩余次数，不要自动重试。',
    'Stopped before launching the program. Check run history and remaining uses. Do not retry automatically.',
    'プログラムの起動前に停止しました。実行履歴と残り回数を確認し、自動で再試行しないでください。',
  ],
  machineFile: [
    '无法确认本机私有文件。请检查本人所有的 0600 配置与凭据文件，保留已有文件并核对授权状态。',
    'Cannot verify private files. Check that you own the profile and credential files with mode 0600. Keep existing files and verify grant status.',
    '非公開ファイルを確認できません。設定と認証情報が本人所有の 0600 ファイルか確認してください。既存ファイルは保持し、許可状態を確認してください。',
  ],
  taskHelp: [
    '任务允许成员申请一次操作。有效期 1–60 分钟，需由所有者在本机另行审批。只输入操作标识，不传程序或参数。',
    'A member can request one action within 1–60 minutes. The owner approves it locally. Use an action ID, never a program or arguments.',
    'メンバーが 1～60 分以内に 1 回だけ操作を申請できます。所有者が手元で承認します。プログラムや引数ではなく操作 ID を指定してください。',
  ],
  taskId: ['任务 ID {0}', 'Task ID {0}', 'タスク ID {0}'],
  taskScope: [
    '组织 {0} · 项目 {1} · 环境 {2} · 资源 {3} · 版本 {4} · 成员 {5} · 操作 {6}',
    'Organization {0} · Project {1} · Environment {2} · Resource {3} · Version {4} · Member {5} · Action {6}',
    '組織 {0} · プロジェクト {1} · 環境 {2} · リソース {3} · バージョン {4} · メンバー {5} · 操作 {6}',
  ],
  taskDuration: ['有效期 {0} 分钟', 'Valid for {0} minutes', '有効期間 {0} 分'],
  taskWindow: ['创建于 {0} · 到期于 {1}', 'Created {0} · Expires {1}', '作成 {0} · 期限 {1}'],
  taskRequestedAt: ['申请于 {0}', 'Requested {0}', '申請 {0}'],
  taskClaimedAt: ['接手于 {0}', 'Claimed {0}', '引き受け {0}'],
  taskFinishedAt: ['结束于 {0}', 'Finished {0}', '終了 {0}'],
  taskReady: ['待申请', 'Ready', '申請可能'],
  taskRequested: ['待审批', 'Requested', '承認待ち'],
  taskClaimed: ['已接手', 'Claimed', '引き受け済み'],
  taskSucceeded: ['成功', 'Succeeded', '成功'],
  taskFailure: ['失败', 'Failed', '失敗'],
  taskCanceled: ['已取消', 'Canceled', 'キャンセル済み'],
  taskExpired: ['已过期', 'Expired', '期限切れ'],
  taskInvalid: ['已失效', 'Invalid', '無効'],
  taskUncertain: ['结果未知，禁止重试', 'Outcome unknown. Do not retry.', '結果不明。再試行禁止'],
  taskEmpty: ['没有任务。', 'No tasks.', 'タスクはありません。'],
  taskListError: [
    '无法完整核对任务列表，未执行操作。',
    'Could not verify the complete task list. No action was taken.',
    'タスク一覧を確認できなかったため、操作を行いませんでした。',
  ],
  taskGrantDenied: [
    '无法授权。请检查资源、成员和担保人状态。已有直接或读者组读取权限的成员不能申请此资源的任务。',
    'Cannot grant this task. Check the resource, member and sponsor. Direct readers and group readers are ineligible.',
    'タスクを許可できません。リソース、メンバー、保証人の状態を確認してください。直接またはグループ経由で閲覧できる人は対象外です。',
  ],
  taskGrantConfirm: [
    '仅允许一次申请，不授予读取权限。输入 grant 确认（隐藏输入）',
    'Allow one request without granting read access. Type grant to confirm (hidden)',
    '閲覧権限を与えずに申請を 1 回許可します。確認のため grant と入力（非表示）',
  ],
  taskCancelConfirm: [
    '取消这项任务，输入 cancel 确认（隐藏输入）',
    'Type cancel to cancel this task (hidden)',
    'このタスクを取り消すには cancel と入力（非表示）',
  ],
  taskGranted: [
    '已允许申请一次。请用任务 ID {0} 配置本机审批策略。',
    'One request allowed. Use task ID {0} in the local approval policy.',
    '申請を 1 回許可しました。タスク ID {0} をローカルの承認ポリシーに設定してください。',
  ],
  taskCanceledId: ['已取消任务 {0}。', 'Canceled task {0}.', 'タスク {0} を取り消しました。'],
  taskApproved: [
    '本机程序执行成功并已确认任务 {0}。请核对目标服务的实际结果。',
    'The local program succeeded and task {0} was acknowledged. Check the outcome at the target service.',
    'ローカルプログラムが成功し、タスク {0} の確認が完了しました。対象サービスで実際の結果を確認してください。',
  ],
  taskWriteUnknown: [
    '任务变更未确认。请先用 keytomo task list 核对任务 ID，不要自动重试。',
    'Task change unconfirmed. Verify the task ID with keytomo task list. Do not retry automatically.',
    'タスクの変更を確認できません。keytomo task list でタスク ID を確認し、自動で再試行しないでください。',
  ],
  taskNotStarted: ['未启动','Not started','未起動'],
  taskStopped: ['程序未启动。请核对启动许可、有效期和本机规则。','The program did not start. Check authorization, expiry and the local policy.','未起動です。許可、期限、端末のルールを確認してください。'],
  taskDenied: [
    '任务未获授权或已失效。请核对任务状态、本机策略、成员和资源版本。',
    'Task not authorized or no longer valid. Check its status, local policy, member and resource version.',
    'タスクは未承認または無効です。状態、ローカルポリシー、メンバー、リソースのバージョンを確認してください。',
  ],
  taskFailed: [
    '本机程序执行失败。请核对目标服务，不要自动重试。',
    'The local program failed. Check the target service. Do not retry automatically.',
    'ローカルプログラムが失敗しました。対象サービスを確認し、自動で再試行しないでください。',
  ],
  taskUnknown: [
    '任务执行或确认结果未知。请核对任务记录和目标服务，禁止重试。',
    'Execution or acknowledgement is uncertain. Check task history and the target service. Do not retry.',
    '実行または確認の結果が不明です。タスク履歴と対象サービスを確認してください。再試行しないでください。',
  ],
  agentConfirm: [
    '以下程序将收到此登录项的明文密码。请确认条目、路径、参数和用途。\n{0}\n仅此次允许，请在 60 秒内输入 {1}',
    'The helper will receive this login password in plaintext. Check the item, path, arguments and purpose.\n{0}\nFor this run only, enter {1} within 60 seconds',
    'このプログラムにログインパスワードを平文で渡します。項目、パス、引数、用途を確認してください。\n{0}\n今回のみ許可する場合は 60 秒以内に {1} と入力',
  ],
  agentDenied: [
    '未授权的本机程序，请检查 ~/.bwu-next/agents.json、文件权限和程序摘要',
    'Helper not authorized. Check ~/.bwu-next/agents.json, permissions and executable digest.',
    '許可されていないプログラムです。~/.bwu-next/agents.json、権限、ダイジェストを確認してください。',
  ],
  agentFailed: [
    '本机程序失败或超时，未转发输出',
    'Helper failed or timed out. Output suppressed.',
    'プログラムが失敗またはタイムアウトしました。出力は表示しません。',
  ],
  agentDone: ['本机程序已正常退出', 'Helper exited successfully', 'プログラムが正常に終了しました'],
  agentPath: ['可信程序绝对路径', 'absolute helper path', '信頼できるプログラムの絶対パス'],

  usage: ['用法', 'Usage', '使い方'],
  account: ['账号安全', 'Account security', 'アカウントのセキュリティ'],
  folder: ['文件夹', 'Folders', 'フォルダー'],
  shelfHelp: [
    '用 archive move 归档，用 trash move 移到回收站。purge 和原有的 remove 都会永久删除条目。',
    'Use archive move to archive an item or trash move to move it to Trash. Both purge and the original remove command permanently delete items.',
    'archive move で保管し、trash move でゴミ箱に移動します。purge と従来の remove は項目を完全に削除します。',
  ],
  archiveLabel: ['归档', 'Archive', 'アーカイブ'],
  trashLabel: ['回收站', 'Trash', 'ゴミ箱'],
  shelfEmpty: ['{0}中没有条目。', '{0} is empty.', '{0}は空です。'],
  shelfStored: ['移入时间 {0}', 'Stored {0}', '移動日時 {0}'],
  shelfExpires: ['到期时间 {0}', 'Expires {0}', '期限 {0}'],
  shelfMissing: [
    '当前位置找不到唯一匹配的条目，请核对 ID。',
    'No unique item here with that ID. Check the ID and location.',
    'この場所で該当する項目を特定できません。ID を確認してください。',
  ],
  trashExpiry: [
    '回收站保留条目和附件 30 天，到期后无法恢复。',
    'Trash keeps items and attachments for 30 days. They cannot be restored after expiry.',
    'ゴミ箱内の項目と添付ファイルは 30 日間保存されます。期限後は復元できません。',
  ],
  shelfMove: [
    '移入{0}后，条目将从当前密码库列表移除。输入 {1} 确认',
    'Move this item out of the active list into {0}? Type {1} to confirm',
    '通常の一覧から{0}に移動するには {1} と入力してください',
  ],
  shelfRestore: [
    '从{0}恢复到密码库，输入 restore 确认',
    'Type restore to return this item from {0} to the active vault',
    '{0}から保管庫に戻すには restore と入力してください',
  ],
  shelfPurge: [
    '从{0}永久删除此条目及附件，无法恢复。输入 purge 确认',
    'Permanently delete this item and its attachments from {0}? This cannot be undone. Type purge to confirm',
    '{0}から項目と添付ファイルを完全に削除します。この操作は取り消せません。確認するには purge と入力してください',
  ],
  shelfMoved: ['已将 {0} 移入{1}。', 'Moved {0} to {1}.', '{0} を{1}に移動しました。'],
  shelfRestored: ['已恢复 {0}。', 'Restored {0}.', '{0} を復元しました。'],
  shelfPurged: ['已永久删除 {0}。', 'Permanently deleted {0}.', '{0} を完全に削除しました。'],
  attachmentInput: ['请使用不超过 1 MiB 的普通文件', 'Choose a regular file up to 1 MiB.', '1 MiB 以下の通常ファイルを選んでください。'],
  missingAttachment: ['找不到条目或附件', 'Item or attachment not found.', '項目または添付ファイルが見つかりません。'],
  noAttachments: ['没有附件', 'No attachments.', '添付ファイルはありません。'],
  uploaded: ['已上传附件 {0}', 'Uploaded attachment {0}', '添付ファイルをアップロードしました {0}'],
  downloaded: ['已保存明文附件', 'Saved the unencrypted file.', '復号したファイルを保存しました。'],
  confirmFileRemoval: ['永久删除此附件，输入 remove 确认', 'Type remove to permanently delete this attachment', '添付ファイルを完全に削除するには remove と入力'],
  attachmentRemoved: ['附件已删除', 'Attachment deleted.', '添付ファイルを削除しました。'],
  folderName: ['文件夹名称', 'Folder name', 'フォルダー名'],
  missingFolder: ['找不到该文件夹 ID', 'Unknown folder ID', 'フォルダー ID が見つかりません'],
  fragment: ['关键词', 'query', '検索語'],
  lookup: ['名称或 ID', 'name or ID', '名前または ID'],
  file: ['文件', 'file', 'ファイル'],
  generateWords: [
    '--words 从 EFF 英文词表随机选取 6–10 个词，默认 6 个，用点分隔。',
    '--words picks 6–10 random English words from the EFF list (default 6), separated by dots.',
    '--words は EFF の英単語を 6～10 個（標準 6 個）ランダムに選び、ドットで区切ります。',
  ],
  generateRules: [
    '密码长度 8–128 位，默认 24 位。每类启用的字符至少出现一次。默认符号为 -_，仅用符号请加 --extended-symbols。--avoid-ambiguous 排除 0Oo1Il。PIN 为 4–12 位数字，默认 6 位。',
    'Passwords use 8–128 characters (default 24) with every enabled class represented. Default symbols are -_. Symbols alone require --extended-symbols. --avoid-ambiguous excludes 0Oo1Il. PINs use 4–12 digits (default 6).',
    'パスワードは 8～128 文字（標準 24 文字）で、有効な各文字種を含みます。標準の記号は -_ です。記号だけの場合は --extended-symbols が必要です。--avoid-ambiguous は 0Oo1Il を除きます。PIN は 4～12 桁（標準 6 桁）です。',
  ],
  generateOutput: [
    '结果以明文写入标准输出，不保存到密码库。请避免录屏或记录终端输出。',
    'Prints the result to standard output in plain text without saving it to the vault. Avoid screen recordings and terminal logs.',
    '生成結果は平文で標準出力に表示され、保管庫には保存されません。画面収録や端末ログにご注意ください。',
  ],
  generateInvalid: [
    '生成选项无效。请运行 keytomo generate --help。',
    'Invalid generator options. Run keytomo generate --help.',
    '生成オプションが無効です。keytomo generate --help を実行してください。',
  ],
  notice: [
    '每次操作单独解锁，退出即锁定。',
    'Each command locks the vault on exit.',
    'コマンドの終了時に保管庫をロックします。',
  ],
  invalid: [
    '命令或参数无效，请运行 keytomo help',
    'Invalid arguments. Run keytomo help.',
    'コマンドまたは引数が無効です。keytomo help を実行してください。',
  ],
  tty: [
    '请在交互式终端输入，禁止通过参数传入主密码',
    'Use an interactive terminal. Never pass your master password as an argument.',
    '対話型端末を使ってください。マスターパスワードを引数で渡さないでください。',
  ],
  cancel: ['已取消', 'Canceled', 'キャンセルしました'],
  deployFailed: [
    '部署未完成，请检查部署提示后重试',
    'Deployment incomplete. Check the deployment logs and try again.',
    'デプロイが完了しませんでした。ログを確認してください。',
  ],
  setup: [
    '开发预览，仅用于测试。\n1  连接已有一串（KeyTomo）服务\n2  在个人 Cloudflare 账户创建\n3  配置现有 Bitwarden 或 Vaultwarden（使用已安装的 bwu）',
    'Developer preview for test data only.\n1  Connect to KeyTomo\n2  Create a vault in your Cloudflare account\n3  Configure Bitwarden or Vaultwarden using the installed bwu',
    '開発プレビューです。テストデータのみを使用してください。\n1  キートモ（KeyTomo）に接続\n2  自分の Cloudflare アカウントに保管庫を作成\n3  インストール済みの bwu で Bitwarden または Vaultwarden を設定',
  ],
  choose: ['选择 1 / 2 / 3', 'Choose 1 / 2 / 3', '選択 1 / 2 / 3'],
  region: [
    '美区输入 us，欧区输入 eu，自建输入完整 HTTPS 地址',
    'Enter us, eu, or a self-hosted HTTPS root URL',
    'us、eu、またはセルフホストの HTTPS ルート URL',
  ],
  email: ['邮箱', 'Email', 'メールアドレス'],
  badEmail: ['邮箱无效', 'Invalid email address', 'メールアドレスが無効です'],
  install: [
    '需要先安装 bitwarden-use',
    'Install bitwarden-use first',
    '先に bitwarden-use をインストールしてください',
  ],
  profile: [
    '新建独立配置。请在当前 shell 使用以下命令',
    'A separate profile was created. In this shell run',
    '独立したプロファイルを作成しました。このシェルで次のコマンドを実行してください',
  ],
  confirmDeploy: [
    '会在所选 Cloudflare 账户创建或更新公网测试服务。输入 deploy 继续',
    'This creates or updates a public test service in the selected Cloudflare account. Type deploy to continue',
    '選択した Cloudflare アカウントに公開テストサービスを作成または更新します。続けるには deploy と入力',
  ],
  root: ['服务根地址', 'Server root URL', 'サーバーのルート URL'],
  incompatible: ['服务协议不匹配', 'Incompatible server protocol', 'サーバーのプロトコルが対応していません'],
  setupCode: ['一次性初始化码', 'One-time setup code', '初期設定用ワンタイムコード'],
  master: ['主密码', 'Master password', 'マスターパスワード'],
  repeat: ['再输入一次主密码', 'Confirm master password', 'マスターパスワードを再入力'],
  mismatch: ['主密码不一致', 'Master passwords do not match', 'マスターパスワードが一致しません'],
  connected: [
    '已连接 {0}，共 {1} 条。仅保存地址和邮箱。',
    'Connected to {0} ({1} items). Only the URL and email are saved.',
    '{0} に接続しました（{1} 件）。URL とメールアドレスのみ保存します。',
  ],
  setupFirst: [
    '请先运行 ./bin/keytomo setup',
    'Run keytomo setup first',
    '先に keytomo setup を実行してください',
  ],
  synced: ['同步完成，共 {0} 条', 'Synced {0} items', '{0} 件を同期しました'],
  thisSession: ['当前登录', 'This session', '現在のセッション'],
  revokeOne: ['只撤销此次登录，已有离线副本不会消失。输入 revoke 确认', 'Revoke this session only. Offline copies remain accessible. Type revoke to confirm', 'このログインだけを取り消します。オフラインのコピーは残ります。revoke と入力してください'],
  revokedOne: ['已撤销此次登录', 'Session revoked', 'ログインを取り消しました'],
  versionEnable: ['将保留最近 50 个旧版本，含密码等敏感字段。输入 enable 确认', 'Keep up to 50 old versions including passwords. Type enable to confirm', 'パスワードを含む履歴を最大50件保存します。enable と入力してください'],
  versionDisable: ['关闭并永久清除本条目的所有历史版本。输入 disable 确认', 'Stop tracking and permanently erase saved versions. Type disable to confirm', '履歴を停止して完全に削除します。disable と入力してください'],
  versionRestore: ['还原字段，保留现有附件和文件夹。输入 restore 确认', 'Restore fields and keep current attachments and folder. Type restore to confirm', '現在の添付とフォルダーを残して復元します。restore と入力してください'],
  versionDone: ['条目版本已更新', 'Item version updated', '項目の履歴を更新しました'],
  teamPreview: ['团队权限演示，仅限虚构数据', 'Team access preview with synthetic data only', '架空データによるチーム権限のプレビュー'],
  reused: ['重复密码', 'Reused password', '使い回し'],
  short: ['少于 12 位', 'Under 12 characters', '12 文字未満'],
  duplicateWarning: ['同一文件夹有内容相同的条目，请核对。', 'Another item in the same folder has matching content. Check both entries.', '同じフォルダーに内容が一致する項目があります。確認してください。'],
  predictableWarning: ['密码与账号相同或仅重复一个字符，请更换。', 'The password matches the username or repeats one character. Change it.', 'パスワードがアカウント名と同じか、1文字の繰り返しです。変更してください。'],
  httpWarning: ['含 HTTP 登录网址，请核对网站是否支持 HTTPS。', 'HTTP login URL. Check if the site supports HTTPS.', 'HTTP のログイン URL があります。HTTPS 対応を確認してください。'],
  dueWarning: ['银行卡本月到期', 'Card expires this month', '今月期限を迎えるカード'],
  expiredWarning: ['银行卡已过期', 'Card expired', '期限切れのカード'],
  guideHint: ['本机按网址匹配官方指南，未联网核对网站设置。请核对其他验证器和组织政策。','Local guide matches only. Check site settings, other authenticators and organization policy.','端末内で照合したガイドです。サイトの設定、他の認証アプリと組織のポリシーも確認してください。'],
  guideEmpty: ['没有匹配的建议。','No matching suggestions.','該当する提案はありません。'],
  passkeyGuide: ['{0} · 核对通行密钥','{0} · Check passkeys','{0} · パスキーを確認'],
  factorGuide: ['{0} · 核对两步验证','{0} · Check two-step login','{0} · 二段階認証を確認'],
  alertSummary: ['需核对的条目 {0} 条', 'Review {0} flagged items', '確認が必要な項目 {0} 件'],
  report: [
    '复用 {0} 条，少于 12 位 {1} 条',
    'Reused passwords: {0}. Under 12 characters: {1}.',
    '使い回し {0} 件、12 文字未満 {1} 件',
  ],
  ambiguous: [
    '没有唯一匹配，请指定 ID',
    'No unique match. Specify an ID.',
    '一致する項目を特定できません。ID を指定してください。',
  ],
  noPass: [
    '该条目无登录密码',
    'This item has no login password',
    'この項目にはログインパスワードがありません',
  ],
  name: ['名称', 'Name', '名前'],
  url: ['网址', 'URL', 'URL'],
  username: ['账号', 'Username', 'ユーザー名'],
  password: ['密码（留空自动生成）', 'Password (leave blank to generate)', 'パスワード（空欄で自動生成）'],
  backup: ['独立备份密码', 'Separate backup password', 'バックアップ専用パスワード'],
  repeatBackup: ['确认备份密码', 'Confirm backup password', 'バックアップ用パスワードを再入力'],
  mismatchBackup: [
    '备份密码不一致',
    'Backup passwords do not match',
    'バックアップ用パスワードが一致しません',
  ],
  backedUp: ['已备份 {0} 条', 'Backed up {0} items', '{0} 件をバックアップしました'],
  backupPassword: ['备份密码', 'Backup password', 'バックアップ用パスワード'],
  backupCreated: ['备份创建时间 {0}', 'Backup created {0}', 'バックアップ作成日時 {0}'],
  previewRestore: [
    '备份共 {0} 条，重复 {1} 条，待恢复 {2} 条',
    '{0} items in backup, {1} duplicates, {2} to restore',
    '合計 {0} 件、重複 {1} 件、復元対象 {2} 件',
  ],
  restore: ['输入 restore 确认新增', 'Type restore to add these items', '追加するには restore と入力'],
  restored: ['已恢复并核验 {0} 条', 'Restored and verified {0} items', '{0} 件を復元し、確認しました'],
  input: [
    '请指定可读取的本地 JSON、CSV 或 1PUX 文件',
    'Specify a readable local JSON, CSV or 1PUX export.',
    'ローカルの JSON、CSV または 1PUX ファイルを指定してください',
  ],
  skip_invalid: ['格式不支持', 'Unsupported format', '未対応の形式'],
  skip_shared: ['组织条目', 'Organization items', '組織の項目'],
  skip_deleted: ['已删除', 'Deleted', '削除済み'],
  skip_reprompt: ['需重新验证', 'Reauthentication required', '再認証が必要'],
  skip_attachment: ['附件', 'Attachments', '添付ファイル'],
  skip_passkey: ['通行密钥', 'Passkeys', 'パスキー'],
  skip_folder: ['文件夹', 'Folders', 'フォルダー'],
  skip_unknown: ['未知字段', 'Unknown fields', '不明なフィールド'],
  skip_fieldConflict: ['字段重名', 'Duplicate field names', '重複するフィールド名'],
  migrationSize: ['导出文件过大', 'The export file is too large.', 'ファイルが大きすぎます。'],
  migrationDocs: ['含独立文档 {0} 个，共 {1} 字节。确认后向服务端上传加密附件。', 'Includes {0} documents ({1} bytes). Confirm to upload encrypted files.', '文書 {0} 件、合計 {1} バイト。確認後に暗号化した添付ファイルを送信します。'],
  mappedFolders: ['映射文件夹 {0} 条', 'Folder paths mapped: {0}', 'フォルダー変換 {0} 件'],
  previewImport: [
    '拟导入 {0} 条，疑似重复 {1} 条，暂不支持 {2} 条',
    '{0} items to import, {1} duplicates, {2} unsupported',
    'インポート対象 {0} 件、重複 {1} 件、未対応 {2} 件',
  ],
  import: ['输入 import 确认', 'Type import to confirm', '確認するには import と入力'],
  imported: ['已导入 {0} 条', 'Imported {0} items', '{0} 件をインポートしました'],
  id: ['需要准确 ID', 'Specify an exact ID', '正確な ID を指定してください'],
  remove: [
    '永久删除 {0}？输入 delete 确认',
    'Permanently delete {0}? Type delete to confirm',
    '{0} を完全に削除しますか？ 確認するには delete と入力',
  ],
  otp: [
    '动态验证码或一次性恢复码',
    'Authenticator or one-time recovery code',
    '認証コードまたは使い捨てのリカバリーコード',
  ],
  fresh: [
    '输入新的动态验证码或未使用的恢复码',
    'Enter a new authenticator code or an unused recovery code',
    '新しい認証コードまたは未使用のリカバリーコードを入力',
  ],
  invalidCode: ['验证码格式不正确', 'Invalid code format', 'コードの形式が無効です'],
  security: [
    '两步验证 {0}，会话数 {1}，剩余恢复码 {2}',
    'Two-step login: {0}. Sessions: {1}. Recovery codes left: {2}.',
    '二段階認証 {0}、セッション数 {1}、残りのリカバリーコード {2}',
  ],
  enabled: ['已开启', 'on', '有効'],
  disabled: ['未开启', 'off', '無効'],
  recoveryLocal: [
    '仅限本机合成演练。需显式设置 KEYTOMO_RECOVERY_PREVIEW=1，只允许 http://127.0.0.1，禁止代理。没有本机配置时仅可用 restore FILE --new-device。',
    'Synthetic local drill only. Set KEYTOMO_RECOVERY_PREVIEW=1 and use http://127.0.0.1 without a proxy. Without an existing profile use restore FILE --new-device.',
    'ローカルのテスト専用です。KEYTOMO_RECOVERY_PREVIEW=1 を設定し、プロキシを使わずhttp://127.0.0.1 のみ使用してください。設定がない端末では restore FILE --new-device を使ってください。',
  ],
  recoveryElsewhere: [
    '已开通，但绑定了其他服务地址。此处不能使用原文件。请核对地址或重新开通。',
    'Recovery is registered for a different server address. Check the original address or enroll again.',
    '別のサーバーに登録されています。元のアドレスを確認するか、再登録してください。',
  ],
  alertsMigration: ['恢复记录不可用，请核对服务端数据库迁移。','Recovery activity unavailable. Check the database migration.','復旧履歴を利用できません。データベースの移行を確認してください。'],
  alertsBacklog: ['全部记录中有 {0} 条通知尚未收到回执。','Notices without receipts across all records ({0})','全履歴の未確認通知（{0} 件）'],
  alertsTitle: [
    '最近的恢复记录（UTC，最多 50 条）',
    'Recent recovery activity (UTC, up to 50 entries)',
    '最近の復旧履歴（UTC、最大 50 件）',
  ],
  alertsUnavailable: [
    '服务端没有提供恢复记录，无法判断是否发生过恢复操作。',
    'The server did not provide recovery history. Previous activity is unknown.',
    'サーバーから復旧履歴が提供されていないため、過去の操作は不明です。',
  ],
  alertsEmpty: [
    '当前没有恢复记录，无法据此判断是否配置了通知。',
    'No recovery events recorded. Notification settings cannot be inferred from an empty history.',
    '復旧履歴は空です。通知設定の有無は判断できません。',
  ],
  alertsFailed: [
    '无法完整核对恢复记录，未显示任何记录。',
    'Could not verify the complete recovery history response. No entries were displayed.',
    '復旧履歴の応答をすべて確認できなかったため、履歴は表示していません。',
  ],
  alertEnabled: ['已开通恢复', 'Recovery enabled', '復旧を有効化'],
  alertReplaced: ['已更换恢复文件', 'Recovery file replaced', '復旧ファイルを再発行'],
  alertRevoked: ['已撤销恢复文件', 'Recovery file revoked', '復旧ファイルを取り消し'],
  alertAuthorized: ['已通过恢复授权', 'Recovery authorized', '復旧を承認'],
  alertRecovered: ['已完成原库恢复', 'Vault recovery completed', '保管庫の復旧が完了'],
  alertInvalidated: ['恢复文件已失效', 'Recovery file invalidated', '復旧ファイルが失効'],
  alertUnconfigured: ['当前未配置接收服务', 'No receiver configured', '現在は通知先の設定なし'],
  alertPending: ['待投递', 'Pending delivery', '配信待ち'],
  alertDelivered: ['已投递', 'Delivered', '配信済み'],
  alertFailed: ['投递失败', 'Delivery failed', '配信失敗'],
  alertsReceipt: [
    '已投递仅表示接收服务返回了回执，无法确认本人是否已读。',
    'Delivered means the receiving service acknowledged the notification. It does not confirm that you read it.',
    '配信済みは通知先サービスが受領したことだけを示します。本人の既読は確認できません。',
  ],
  alertsReview: [
    '若有非本人操作，请立即核查登录会话和恢复状态，必要时运行 keytomo reset-access 重置访问。',
    'If you do not recognize an action, check sessions and recovery status immediately. Use keytomo reset-access if needed.',
    '心当たりのない操作があれば、すぐにセッションと復旧状態を確認し、必要に応じて keytomo reset-access でアクセスをリセットしてください。',
  ],
  recoveryStatus: [
    '本机演练 · 原库恢复 {0}，两步验证 {1}。改密、修改两步验证、重置访问或注销全部会话会使原恢复文件失效。',
    'Local drill · Vault recovery {0}, two-step login {1}. Changing the password or MFA, resetting access or signing out all sessions invalidates the recovery file.',
    'ローカルテスト · 保管庫の復旧 {0}、二段階認証 {1}。パスワードや二段階認証の変更、アクセスのリセット、全セッションの終了で復旧ファイルは無効になります。',
  ],
  recoveryFile: [
    '请检查文件。新文件必须不存在，已有文件必须是本人所有的 0600 普通文件，1–4096 字节。拒绝链接及不安全的目录。',
    'Check the file. New paths must be unused. Existing files must be private regular files you own, mode 0600, 1–4096 bytes. Links and unsafe directories are rejected.',
    'ファイルを確認してください。新規の保存先は未使用で、既存ファイルは本人所有の通常ファイル（0600、1～4096 バイト）に限ります。リンクや安全でないディレクトリは使えません。',
  ],
  recoveryOrigin: [
    '请独立核对并输入原服务器地址，含协议和端口，末尾不要加斜杠（隐藏输入）',
    'Verify and enter the original server origin including scheme and port, without a trailing slash (hidden)',
    '元のサーバーのアドレスを確認し、プロトコルとポートを含めて末尾のスラッシュなしで入力（非表示）',
  ],
  recoveryEmail: ['核对并输入原账号邮箱（隐藏输入）', 'Verify and enter the original account email (hidden)', '元のアカウントのメールアドレスを確認して入力（非表示）'],
  recoveryMismatch: [
    '服务器地址或邮箱与本机配置不符，已停止。',
    'Server origin or email does not match this local profile. Stopped.',
    'サーバーのアドレスまたはメールアドレスが端末の設定と一致しないため中止しました。',
  ],
  recoveryEnable: [
    '本机演练。新文件生效后旧文件将失效。请与验证器分开保管。输入 ENABLE 确认（隐藏输入）',
    'Local drill. Activation replaces any previous file. Store separately from the authenticator. Type ENABLE to confirm (hidden)',
    'ローカルテストです。有効化すると古いファイルは無効になります。認証器とは別に保管してください。確認のため ENABLE と入力（非表示）',
  ],
  recoveryRevoke: [
    '撤销后无法用原文件恢复。输入 REVOKE 确认（隐藏输入）',
    'The current recovery file will stop working. Type REVOKE to confirm (hidden)',
    '現在の復旧ファイルが使えなくなります。確認のため REVOKE と入力（非表示）',
  ],
  recoveryRestore: [
    '本机恢复将重设主密码，撤销旧会话、分享、成员访问和恢复文件。输入 RESTORE 确认（隐藏输入）',
    'Local recovery resets the master password and revokes old sessions, shares, member access and the recovery file. Type RESTORE to confirm (hidden)',
    'マスターパスワードを再設定し、以前のセッション、共有、メンバーのアクセス、復旧ファイルを無効にします。確認のため RESTORE と入力（非表示）',
  ],
  recoveryOTP: [
    '输入验证器最新的六位动态码，不能复用登录码（隐藏输入）',
    'Enter a fresh six-digit authenticator code, different from the login code (hidden)',
    'ログイン時とは異なる新しい 6 桁の認証コードを入力（非表示）',
  ],
  recoveryOTPError: [
    '需要新的六位动态码，不能使用登录时的动态码或一次性恢复码。',
    'A fresh six-digit authenticator code is required. Do not reuse the login code or use a recovery code.',
    '新しい 6 桁の認証コードが必要です。ログイン時のコードやリカバリーコードは使えません。',
  ],
  recoveryEnabled: [
    '本机演练成功。恢复文件已写入、读回并激活。请离线保管，切勿上传或发送。',
    'Local drill complete. The file was saved, read back and activated. Keep it offline. Never upload or send it.',
    '復旧ファイルを保存し、再読み込みして有効化しました。オフラインで保管し、アップロードや送信をしないでください。',
  ],
  recoveryRevoked: ['已撤销恢复文件，磁盘文件未删除。', 'Recovery revoked. Local files were not deleted.', '復旧を無効にしました。端末のファイルは削除していません。'],
  recoveryRestored: [
    '恢复完成。请用新主密码重新登录，核对条目并重新开通恢复。',
    'Recovery completed. Sign in with the new password, verify your items and enable recovery again.',
    '復旧が完了しました。新しいパスワードで再ログインし、項目を確認して復旧を再度有効にしてください。',
  ],
  recoveryMatched: [
    '当前生效版本和签名密钥匹配。此检查不会验证解封密钥或执行恢复。',
    'Active version and signing key match. This does not test the wrapping key or perform a restore.',
    '有効な版と署名鍵が一致しました。復号用の鍵の確認や復旧処理は行いません。',
  ],
  recoveryInactive: [
    '此文件与当前生效版本不匹配。请保留其他文件。',
    'Not the active recovery file. Keep your other copies.',
    '有効な復旧ファイルと一致しません。他のファイルを保管してください。',
  ],
  recoveryPending: [
    '未确认激活。请保留新旧文件，不要覆盖。用 recovery check FILE 分别核对版本。',
    'Activation unconfirmed. Keep old and new files without overwriting them. Check each version with recovery check FILE.',
    '有効化を確認できません。新旧のファイルを上書きせず保管し、recovery check FILE で各ファイルを確認してください。',
  ],
  recoveryNotSubmitted: [
    '没有提交改密请求。请核对文件、服务器地址、账号和最新动态码。',
    'No password change was submitted. Check the file, server, account and current authenticator code.',
    'パスワード変更は送信されていません。ファイル、サーバー、アカウント、最新の認証コードを確認してください。',
  ],
  recoveryRestoreFailed: [
    '恢复结果未确认。请保留文件，不要重复提交，先用新主密码尝试登录核对。',
    'Recovery unconfirmed. Keep the file. Do not submit again. Try signing in with the new password to verify.',
    '復旧結果を確認できません。ファイルを保管し、再送信せず新しいパスワードでログインを試してください。',
  ],
  recoveryFailed: [
    '操作未确认。请核对本机演练服务、登录和验证器状态。重试前先查看恢复状态。',
    'Operation unconfirmed. Check the local drill service, login and authenticator. Verify recovery status before retrying.',
    '操作結果を確認できません。ローカルのテストサービス、ログイン、認証器を確認し、再試行前に復旧状態を確認してください。',
  ],
  newPassword: [
    '新主密码（至少 14 个字符）',
    'New master password (at least 14 characters)',
    '新しいマスターパスワード（14 文字以上）',
  ],
  confirmPassword: ['确认新主密码', 'Confirm new master password', '新しいマスターパスワードを再入力'],
  invalidPassword: [
    '新主密码需要至少 14 个字符，且不能与旧密码相同',
    'Choose a different master password of at least 14 characters',
    '以前と異なる 14 文字以上のマスターパスワードが必要です',
  ],
  change: [
    '更改主密码将注销所有会话。输入 change 确认',
    'Changing your master password signs out all sessions. Type change to confirm',
    'マスターパスワードを変更すると全セッションが終了します。確認するには change と入力',
  ],
  resetAccess: [
    '永久撤销全部团队链接、临时分享、下载票据和登录会话。条目保留，需重新邀请。输入 RESET 确认',
    'Permanently revoke team links, shares, download tickets and all sessions. Items stay intact. Members must be invited again. Type RESET to confirm',
    'チームと共有のリンク、ダウンロード権、全セッションを無効にします。項目は保持され、再招待が必要です。RESET と入力してください',
  ],
  accessReset: ['全部链接和会话已撤销，其他设备的离线副本仍可用。', 'All links and sessions revoked. Other offline copies remain usable.', 'リンクとセッションを無効化しました。他の端末のオフラインコピーは残ります。'],
  revoke: [
    '注销所有会话，包括当前会话。输入 revoke 确认',
    'Sign out all sessions, including this one. Type revoke to confirm',
    '現在のセッションを含む全セッションを終了します。確認するには revoke と入力',
  ],
  changed: [
    '主密码已更改，所有会话已注销。其他设备的旧离线快照仍需单独清除。',
    'Master password changed. All sessions signed out. Remove old offline snapshots on each device.',
    'マスターパスワードを変更し、全セッションを終了しました。各端末で以前のオフラインデータを削除してください。',
  ],
  revoked: [
    '所有会话已注销。离线快照仍可用。',
    'All sessions signed out. Offline snapshots are still available.',
    '全セッションを終了しました。オフラインデータは引き続き利用できます。',
  ],
  exists: [
    '目标文件已存在，请另选路径',
    'Destination already exists. Choose a different path.',
    '保存先は既に存在します。別のパスを選んでください。',
  ],
  failed: [
    '操作失败，请检查连接、输入内容和账号状态',
    'Operation failed. Check the connection, input and account status.',
    '操作できませんでした。接続、入力内容、アカウントの状態を確認してください。',
  ],
}

export function translator(lang) {
  const index = { zh: 0, en: 1, ja: 2 }[lang]
  return (key, ...values) => {
    const template = messages[key]?.[index]
    if (!template) throw Error('Missing translation: ' + key)
    return template.replace(/\{(\d+)\}/g, (_, i) => String(values[i]))
  }
}

// Never echo arbitrary server replies, failed input or file contents in the terminal.
const libraryErrors = new Map([
  ["请选择可读取的导出文件", ["Choose a readable export file.", "読み取り可能なファイルを選んでください。"]],
  ["导出文件过大", ["File too large. Use JSON or CSV up to 20 MB, or 1PUX up to 32 MiB.", "ファイルが大きすぎます。JSON・CSV は 20 MB、1PUX は 32 MiB までです。"]],
  ["无法读取 1PUX，请检查文件完整性并使用版本 3", ["Check that the 1PUX file is intact and uses version 3.", "1PUX ファイルの破損がないか、バージョン 3 かを確認してください。"]],
  ["导出文件需要使用 UTF-8 编码", ["Use a UTF-8 encoded export.", "UTF-8 で書き出してください。"]],
  ["CSV 超过导入限制", ["CSV limit exceeded. Use at most 10,000 rows, 64 columns and 64 KiB per row.", "CSV は 10,000 行、64 列、1 行 64 KiB までです。"]],
  ["无法识别导出格式，请检查 CSV 表头和引号", ["Unrecognized export. Check the CSV header and quotation marks.", "未対応の形式です。CSV の見出しと引用符を確認してください。"]],
  ['JSON 格式无效', ['Invalid JSON file.', 'JSON ファイルの形式が正しくありません。']],
  [
    '请检查当前主密码和验证码，或重新登录',
    [
      'Check your current password and verification code, or sign in again',
      '現在のパスワードと認証コードを確認するか、再度ログインしてください',
    ],
  ],
  [
    '需要动态验证码或恢复码',
    ['Enter a valid authenticator or recovery code', '有効な認証コードまたはリカバリーコードが必要です'],
  ],
  ['Invalid folder name', ['Invalid folder name', 'フォルダー名が無効です']],
  [
    '请输入 HTTPS 服务根地址',
    ['Enter the HTTPS root URL of the service', 'サービスの HTTPS ルート URL を入力してください'],
  ],
  ['Invalid URL', ['Invalid server URL', 'サーバー URL が無効です']],
  ['登录或参数错误', ['Invalid credentials or request', 'ログイン情報または入力内容が正しくありません']],
  ['请重新登录', ['Sign in again', '再度ログインしてください']],
  ['初始化码无效', ['Invalid setup code', '初期設定コードが無効です']],
  [
    '数据已变更，请刷新',
    ['The data changed. Sync and try again.', 'データが変更されました。同期して再試行してください。'],
  ],
  ['不支持的条目', ['Unsupported item', '未対応の項目です']],
  [
    '请求过多，请稍后再试',
    ['Too many attempts. Try again later.', '試行回数が多すぎます。後でもう一度お試しください。'],
  ],
  [
    '主密码至少 14 个字符',
    ['The master password needs at least 14 characters', 'マスターパスワードは 14 文字以上必要です'],
  ],
  [
    '需要 Bitwarden 未加密的个人 JSON 导出文件',
    [
      'Provide an unencrypted personal Bitwarden JSON export',
      '暗号化されていない Bitwarden 個人用 JSON が必要です',
    ],
  ],
  [
    '导出文件含重复文件夹 ID',
    ['Duplicate folder ID in export', 'エクスポートファイルのフォルダー ID が重複しています'],
  ],
  ['导入预览已失效，请重新预览', ['Preview the import again', 'インポートを再確認してください']],
  [
    '请使用至少 14 个字符的独立备份密码',
    [
      'Use a separate backup password of at least 14 characters',
      '14 文字以上のバックアップ専用パスワードが必要です',
    ],
  ],
  [
    '备份密码不正确或文件已损坏',
    ['Incorrect backup password or damaged file', 'バックアップパスワードが違うか、ファイルが壊れています'],
  ],
  [
    '文件夹名不能为空、首尾不能有空白，且不能超过 512 个 UTF-8 字节。请在源库改名后重新备份。',
    [
      'Folder names must be nonempty, have no surrounding whitespace and fit in 512 UTF-8 bytes. Rename in the source vault and back up again.',
      'フォルダー名は前後に空白を含まない空でない名前で、UTF-8 で 512 バイト以内にしてください。元の保管庫で名前を変更し、再度バックアップしてください。',
    ],
  ],
  ['备份文件将超过 32 MiB', ['Backup would exceed 32 MiB', 'バックアップが 32 MiB を超えます']],
  [
    '存在不受支持的条目，已取消整份备份或恢复',
    [
      'Unsupported item. Backup or restore canceled.',
      '未対応の項目が含まれるためバックアップまたは復元を中止しました。',
    ],
  ],
  [
    '目标密码库已变化，请重新预览备份',
    [
      'The target vault changed. Preview the backup again.',
      '復元先に変更があります。バックアップを再確認してください。',
    ],
  ],
  ['不支持的动态验证码配置', ['Unsupported authenticator configuration', '未対応の認証コード設定です']],
  ['无法确认撤销结果，请重新登录核对会话和链接，并检查本机离线副本。', ['Revocation could not be confirmed. Sign in again and check sessions, links and offline copies.', '取り消し結果を確認できません。再ログインし、セッションとリンク、オフラインコピーを確認してください。']],
  ['Authentication failed', ['Authentication failed', '認証に失敗しました']],
])
export class CliError extends Error {}
export function describeError(error, lang) {
  if (error instanceof CliError) return error.message
  const t = translator(lang)
  if (error.code === 'EEXIST') return t('exists')
  const known = libraryErrors.get(error.message)
  if (known) return lang === 'zh' ? error.message : known[lang === 'ja' ? 1 : 0]
  const count = error.message?.match(/^(?:已确认导入|已收到) (\d+) 条/)
  if (count)
    return {
      zh: '已确认写入 ' + count[1] + ' 条，请同步后重新预览。',
      en: count[1] + ' writes confirmed. Sync and preview again.',
      ja: count[1] + ' 件の書き込みを確認しました。同期して再確認してください。',
    }[lang]
  return t('failed')
}
