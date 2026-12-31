import tty from 'node:tty'
import { parseMemberLink } from '../ui/team-client.js'
import { machineState } from './machines.mjs'
import { CliError, translator } from './language.mjs'

const messages = {
  taskUnknownHistory: ['Task history unavailable. Check separately.', '任务记录不可用，请另行核对。', 'タスク履歴を取得できません。別途確認してください。'],
  machineEvidence: ['Scheduled grants · claims / possible machine deliveries / unknown. Check rotation after delivery. Human access is unproven.',
    '定时授权 · 领取 / 机器可能取值 / 结果未知。交付后请核对换密，不代表成员本人看过。',
    '定期許可 · 受付 / マシンへの配信可能性 / 結果不明。配信後は更新を検討。本人の閲覧は未確認です。'],
  machineUnavailable: ['Scheduled history unavailable. Check separately.','定时授权记录不可用，请另行核对。','定期許可の履歴を取得できません。別途確認してください。'],
  taskEvidence: ['A task does not show that the member saw a secret. Verify uncertain outcomes at the destination.',
    '任务记录不能证明成员看过明文。结果未知时请到目标系统核对。','タスク履歴からメンバーの平文閲覧は判断できません。結果不明の場合は実行先で確認してください。'],
  taskCounts: ['Tasks · grants / requests / starts authorized / uncertain', '任务 · 授权 / 申请 / 允许启动 / 结果未知', 'タスク · 許可 / 申請 / 起動許可 / 結果不明'],
  lastDispatch: ['Latest start authorization', '最近允许启动时间', '直近の起動許可'],
  taskCancelable: ['Can cancel with', '可取消', '取り消し可能'],
  unresolvedTask: ['Unknown task outcome','任务结果未知','タスク結果不明'],
  noDispatch: ['No start record','无启动许可记录','起動許可の記録なし'],
  taskClaimed: ['Already claimed. Check outcome', '已接手，请核对结果', '引き受け済み。結果を確認してください'],

  help: ['Team preview for synthetic data. Values are never printed.', '团队预览仅用于合成数据，变量值不会显示。', 'チームプレビューはテストデータ専用です。値は表示しません。'],
  groups: ['Reader groups', '读者组', '閲覧グループ'],
  label: ['Group name (hidden)', '组名（隐藏输入）', 'グループ名（非表示）'],
  direct: ['Direct recipients', '直接授权', '直接の割り当て'],
  impact: ['Resources to re-encrypt', '将重新加密的资源', '再暗号化するリソース'],
  gain: ['New readers', '新增读者', '追加される閲覧者'],
  lose: ['Readers losing access', '将失去权限的读者', '閲覧できなくなる人'],
  retained: ['Retained via direct access or another group', '通过直接授权或其他组保留权限', '直接の割り当てまたは他のグループで引き続き閲覧可能'],
  inactive: ['Inactive members receive no new access', '失效成员不会获得新授权', '無効なメンバーへの新規付与はありません'],
  scope: [
    'Group access covers every variable in each linked resource. Direct grants and other groups may keep access active.',
    '组授权覆盖每项关联资源的全部变量。直接授权或其他组仍可能保留读取权限。',
    'グループの権限は関連するリソース内の全変数に及びます。直接の割り当てや他のグループで閲覧権限が残る場合があります。',
  ],
  viaGroup: [
    'Access is assigned through a group. Direct permissions were not changed. Check team group-list and use group-drop or group-detach first.',
    '成员有组授权，未修改直接权限。请先用 team group-list 核对，按需执行 group-drop 或 group-detach。',
    'グループ経由の権限があります。直接の権限は変更していません。team group-list で確認し、先に group-drop または group-detach を実行してください。',
  ],
  detachFirst: [
    'Detach this resource from every group with team group-detach before deleting it.',
    '请先用 team group-detach 将该资源从所有读者组解除关联，再删除资源。',
    '先に team group-detach ですべてのグループから関連付けを解除してください。',
  ],
  groupLimit: [
    'A group can have up to 32 members and 32 resources. Each resource can have up to 32 active readers.',
    '每组最多 32 名成员和 32 项资源。每项资源最多 32 名有效读者。',
    'グループごとにメンバーとリソースは各 32 件までです。各リソースの有効な閲覧者は 32 人までです。',
  ],
  deleteGroup: [
    'Delete this reader group and its grants. The resources themselves remain.',
    '删除此读者组及其授权，保留资源本身。',
    'この閲覧グループとその割り当てを削除します。リソース自体は残ります。',
  ],
  members: ['Members', '成员', 'メンバー'],
  resources: ['Resources', '资源', 'リソース'],
  employee: ['Employee', '员工', '従業員'],
  guest: ['Guest', '访客', 'ゲスト'],
  active: ['Active', '有效', '有効'],
  blocked: ['Inactive', '已失效', '無効'],
  sponsor: ['Sponsor', '担保人', '保証人'],
  expires: ['Expires', '到期时间', '期限'],
  assigned: ['Assigned', '已分配', '割り当て済み'],
  readable: ['Can read', '当前可读', '閲覧可能'],
  review: ['Check whether rotation is needed', '核对是否需要轮换', '更新要否を確認'],
  rotate: ['Review rotation at source', '待核对来源系统轮换', '発行元での更新を確認'],
  deleted: ['Resource removed', '资源已删除', '削除済みリソース'],
  receipt: ['Ciphertext delivered', '已交付密文', '暗号文を配信'],
  linkHistory: ['Member link deliveries','成员链接交付记录','メンバーリンクへの配信'],
  noReceipt: ['No recorded delivery', '未查到交付记录', '配信記録なし'],
  sponsored: ['Sponsored guest', '担保访客', '保証対象のゲスト'],
  invited: ['Member invited', '已邀请成员', 'メンバーを招待'],
  revoked: ['Membership revoked', '已撤销成员资格', 'メンバーを無効化'],
  observedMember: ['Member observed at migration', '迁移时观察到成员', '移行時に確認されたメンバー'],
  observed: ['Assigned at migration', '迁移时观察到授权', '移行時に確認された割り当て'],
  granted: ['Access granted', '已授予权限', '閲覧権限を付与'],
  removed: ['Access removed', '已移除授权', '閲覧権限を削除'],
  unknown: [
    'Some permission history is unavailable. Earlier grants and removals are unknown.',
    '授权变更历史不完整，早期授权与移除情况未知。',
    '権限の変更履歴が不完全です。過去の付与と削除の状況は不明です。',
  ],
  distinguish: [
    'Permission history alone does not show a delivery. Migration records show only the state when observed.',
    '曾有权限不代表实际领取。迁移记录只表示当时观察到的授权状态。',
    '権限履歴だけでは配信の有無は分かりません。移行記録は確認時点の状態のみを示します。',
  ],
  evidence: [
    'Delivery to a link does not prove who decrypted it. A new version does not prove the source value changed.',
    '交付记录无法证明具体是谁解密。版本更新也无法证明来源系统已换值。',
    'リンクへの配信記録から復号した人は特定できません。版の変更だけでは発行元の値の更新を確認できません。',
  ],
  revoke: [
    'This blocks the member and sponsored guests. Check previously shared values for rotation.',
    '成员和受其担保的访客都会失去访问权限。请核对已经共享的值是否需要轮换。',
    '本人と保証対象のゲストのアクセスを停止します。共有済みの値の更新要否を確認してください。',
  ],
  name: ['Member label (hidden)', '成员名称（隐藏输入）', 'メンバー名（非表示）'],
  days: ['Guest validity in days (1–365)', '访客有效天数（1–365）', 'ゲストの有効日数（1～365）'],
  tty: [
    'Invitations require a terminal for input and both outputs. Do not redirect or record the session.',
    '邀请需要在交互终端运行，禁止重定向输入和输出。请勿录制会话。',
    '招待には入出力すべてが対話型端末である必要があります。転送や録画は避けてください。',
  ],
  reveal: [
    'Anyone with the link can read assigned values. Display it once in this terminal? It cannot be retrieved later.',
    '持有链接的人都能读取所分配的值。确认只在本终端显示一次？之后无法找回。',
    'リンクの所持者は共有された値を読めます。この端末で一度だけ表示しますか？再表示はできません。',
  ],
  lost: [
    'Invitation not confirmed. Check team list and revoke any new link you cannot account for before retrying.',
    '邀请结果未确认。请检查 team list，先撤销无法确认的新链接，再重试。',
    '招待結果を確認できません。team list で不明な新規リンクを無効にしてから再試行してください。',
  ],
  owner: ['New resources start with owner-only access.', '新资源初始仅所有者可读。', '新規リソースは最初は所有者だけが閲覧できます。'],
  project: ['Project ID (visible to server)', '项目 ID（服务端可见）', 'プロジェクト ID（サーバーに表示）'],
  environment: ['Environment (visible to server)', '环境（服务端可见）', '環境（サーバーに表示）'],
  variable: ['Variable name (hidden)', '变量名（隐藏输入）', '変数名（非表示）'],
  value: ['New value (hidden)', '新值（隐藏输入）', '新しい値（非表示）'],
  repeat: ['Repeat value (hidden)', '再次输入新值（隐藏输入）', '値を再入力（非表示）'],
  mismatch: ['Values do not match.', '两次输入不一致。', '値が一致しません。'],
  replace: ['Replace existing value', '替换已有值', '既存の値を置換'],
  append: ['Add variable', '添加变量', '変数を追加'],
  remaining: ['Remaining recipients', '保留授权的成员', '変更後の共有相手'],
  drop: ['Also remove these invalid assignments', '同时移除以下已失效的授权', '以下の無効な割り当ても削除'],
  denyFirst: ['Remove inactive recipients with team deny first.', '请先用 team deny 移除失效授权。', '先に team deny で無効な割り当てを削除してください。'],
  grant: ['This grants access to every variable in the resource.', '将授予该资源内全部变量的读取权限。', 'リソース内の全変数への閲覧を許可します。'],
  remove: ['Permanently delete the team resource and all its variables.', '永久删除此团队资源和全部变量。', 'このチームリソースと全変数を完全に削除します。'],
  last: ['Use team remove to delete the last variable and its resource.', '删除最后一个变量请用 team remove 删除资源。', '最後の変数は team remove でリソースごと削除してください。'],
  source: [
    'This changes the team copy only. Rotate the source separately. Previously received copies cannot be recalled.',
    '仅修改团队副本。请另行在来源系统轮换，已经领取的副本无法收回。',
    'チームのコピーだけを変更します。発行元でも値を更新してください。取得済みのコピーは回収できません。',
  ],
  emergency: [
    'Emergency stop: remove every reader, detach from all reader groups, revoke scheduled grants and cancel pending tasks for this resource. Other resources are not changed.',
    '泄露应急：移除此资源的全部读者，解除所有读者组关联，撤销定时授权，取消未接手的任务。其他资源不受影响。',
    '緊急停止：このリソースの閲覧者をすべて外し、全グループから切り離し、定期許可を無効化し、未着手のタスクを取り消します。他のリソースは変わりません。',
  ],
  exposure: ['May already hold a value from this resource', '可能已经拿到过此资源的值', 'このリソースの値を取得済みの可能性がある相手'],
  exposureCounts: ['Deliveries / scheduled starts / task starts / unfinished', '领取 / 定时启动 / 任务启动 / 未见结果', '配信 / 定期起動 / タスク起動 / 結果未着'],
  exposureLast: ['Latest', '最近一次', '直近'],
  exposureOnlyGranted: ['Had access, no recorded delivery', '有过权限，未查到交付', '権限あり、配信記録なし'],
  exposureNone: ['No recorded release', '未查到交付或启动记录', '配信や起動の記録はありません'],
  exposureLimits: [
    'Counts cover all versions and only what this server released. They do not prove decryption. Copies made elsewhere and reads by the owner are not recorded.',
    '统计包含所有版本，只反映本服务交付过什么，不能证明有人解密。别处的副本和所有者自己的读取没有记录。',
    '全バージョンの集計で、このサーバーが渡したものだけを示します。復号の証明にはなりません。外部のコピーや所有者自身の閲覧は記録されません。',
  ],
  exposureUnavailable: ['Exposure history unavailable. Check team review for each member.', '无法取得交付情况，请用 team review 逐人核对。', '配信状況を取得できません。team review でメンバーごとに確認してください。'],
  stopped: [
    'Stopped here only. The leaked value still works until you replace it at the source.',
    '只停了这里的访问。泄露的值在来源系统换掉之前仍然有效。',
    '停止したのはここでのアクセスだけです。発行元で値を変更するまで、漏えいした値は有効です。',
  ],
  stoppedNext: [
    'Next: issue a new value at the source, switch its users, disable the old value, check the source access log, then run team set before granting access again.',
    '接下来：在来源系统签发新值，切换使用方，停用旧值，核对来源系统的访问日志。用 team set 写入新值后，再重新授权。',
    '次の手順：発行元で新しい値を発行し、利用側を切り替え、古い値を無効にして、発行元のアクセスログを確認します。team set で新しい値を保存してから、改めて許可してください。',
  ],
  stopUnfinished: [
    'Runs already started cannot be stopped from here. Check them on the machine that ran them.',
    '已经启动的操作无法从这里中止，请到执行的机器上核对。',
    '起動済みの処理はここから止められません。実行したマシンで確認してください。',
  ],
  confirm: ['Confirm by typing', '确认请输入', '確認のため入力'],
  cancel: ['Canceled.', '已取消。', 'キャンセルしました。'],
  done: ['Done', '已完成', '完了'],
  invalid: ['Invalid team command or input.', '团队命令或输入无效。', 'チームコマンドまたは入力が無効です。'],
  missing: ['No unique match. Check the ID and current permissions.', '找不到唯一匹配，请检查 ID 和当前权限。', '対象を特定できません。ID と現在の権限を確認してください。'],
  failed: ['Operation not confirmed. Check team list before retrying.', '操作结果未确认。重试前请检查 team list。', '操作結果を確認できません。再試行前に team list を確認してください。'],
}
function translate(lang) {
  const index = lang === 'ja' ? 2 : lang === 'zh' || lang === 'zh-CN' ? 1 : 0
  return key => messages[key][index]
}

export function teamHelp(lang) {
  return [
    '  team events [AFTER [THROUGH]] | team changes [AFTER [THROUGH]]',
    '  team list | team review <MEMBER_ID> | team revoke <MEMBER_ID>',
    '  team group-list | team group-create | team group-delete <GROUP_ID>',
    '  team group-add <GROUP_ID> <MEMBER_ID> | team group-drop <GROUP_ID> <MEMBER_ID>',
    '  team group-attach <GROUP_ID> <RESOURCE_ID> | team group-detach <GROUP_ID> <RESOURCE_ID>',
    '  team invite employee | team invite guest <SPONSOR_ID>',
    '  team create | team set <RESOURCE_ID> | team unset <RESOURCE_ID>',
    '  team grant <RESOURCE_ID> <MEMBER_ID> | team deny <RESOURCE_ID> <MEMBER_ID>',
    '  team remove <RESOURCE_ID>',
    '  team exposure <RESOURCE_ID> | team emergency <RESOURCE_ID>',
    translate(lang)('help'),
  ].join('\n')
}

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
const scope = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value)
const credential = /#v1\.|\/team#|[a-f\d]{64}|(?:^|[^a-z0-9_-])[a-z0-9_-]{43}(?:$|[^a-z0-9_-])/i
const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const terminal = () => [0, 1, 2].every(fd => tty.isatty(fd))

export function validTeamArgs(args) {
  if (!Array.isArray(args)) return false
  const [verb, first, second] = args
  if (verb === 'events' || verb === 'changes') return args.length <= 3 && args.slice(1).every(x =>
    typeof x==='string' && /^(0|[1-9][0-9]*)$/.test(x) && Number.isSafeInteger(Number(x))) &&
    (second === undefined || Number(first)<=Number(second))
  if (['list','create','group-list','group-create'].includes(verb)) return args.length === 1
  if (verb === 'invite') return (args.length === 2 && first === 'employee') ||
    (args.length === 3 && first === 'guest' && uuid(second))
  if (['grant','deny','group-add','group-drop','group-attach','group-detach'].includes(verb))
    return args.length === 3 && uuid(first) && uuid(second)
  if (verb === 'group-delete') return args.length === 2 && uuid(first)
  return args.length === 2 && ['review','revoke','set','unset','remove','exposure','emergency'].includes(verb) && uuid(first)
}

function eligible(m, members) {
  const valid = x => x?.active === true && (x.expiresAt === null || x.expiresAt > Date.now())
  return valid(m) && (m.kind === 'employee' || members.some(s =>
    s.id === m.sponsorId && s.kind === 'employee' && valid(s)))
}

function display(text) {
  return typeof text === 'string' && text.length <= 128 && !credential.test(text) && !controls.test(text)
    ? JSON.stringify(text) : '[…]'
}

function timestamp(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error()
  return new Date(value).toISOString()
}

const idList = ids => Array.isArray(ids) && ids.length <= 32 && ids.every(uuid) && new Set(ids).size === ids.length
const groupName = group => [group.id, display(group.label), group.version].join(' · ')
const joined = ids => ids.join(' ') || '—'
const linked = (groups, id) => groups.filter(group => group.resourceIds.includes(id))
const groupedIds = (groups, id) => [...new Set(linked(groups,id).flatMap(group => group.memberIds))]
// Legacy resources have only memberIds. Never use that fallback when any
// reader group is attached: memberIds may include inherited permissions.
function directIds(resource, groups) {
  if (resource.directIds !== undefined) {
    if (!idList(resource.directIds)) throw Error()
    return resource.directIds
  }
  if (linked(groups,resource.id).length) throw Error()
  return resource.memberIds
}

function validate({orgId, members, resources, events, groups = []}) {
  const unique = rows => Array.isArray(rows) && new Set(rows.map(row => row.id)).size === rows.length
  if (!uuid(orgId) || !unique(members) || !unique(resources) || !Array.isArray(events)) throw Error()
  if (!unique(groups)) throw Error()
  for (const g of groups) {
    if (!uuid(g.id) || !uuid(g.version) || typeof g.label !== 'string' || !g.label.trim() ||
        g.label.length > 100 || !idList(g.memberIds) || !idList(g.resourceIds) ||
        !g.memberIds.every(id => members.some(m => m.id === id)) ||
        !g.resourceIds.every(id => resources.some(r => r.id === id))) throw Error()
  }
  for (const m of members) {
    if (!uuid(m.id) || !['employee','guest'].includes(m.kind) || typeof m.active !== 'boolean' ||
        (m.kind === 'employee' ? m.sponsorId !== null : !uuid(m.sponsorId) || m.expiresAt === null)) throw Error()
    if (m.expiresAt !== null) timestamp(m.expiresAt)
  }
  for (const r of resources) {
    if (!uuid(r.id) || !uuid(r.version) || !scope(r.vaultId) || !scope(r.environment) ||
        !idList(r.memberIds)) throw Error()
    const direct = directIds(r,groups)
    const inherited = groupedIds(groups,r.id)
    if (!r.memberIds.every(id => direct.includes(id) || inherited.includes(id))) throw Error()
  }
  for (const e of events) {
    if (!uuid(e.memberId) || !uuid(e.resourceId) || !uuid(e.version)) throw Error()
    timestamp(e.at)
  }
}

const resourceName = r => [r.id, display(r.vaultId), display(r.environment), r.version].join(' · ')
function memberName(m, members, t) {
  const parts = [m.id, display(m.label), t(m.kind), t(eligible(m,members) ? 'active' : 'blocked')]
  if (m.sponsorId) parts.push(t('sponsor') + ' ' + m.sponsorId)
  if (m.expiresAt !== null) parts.push(t('expires') + ' ' + timestamp(m.expiresAt))
  return parts.join(' · ')
}

// Whitelist audit fields. Never serialize arbitrary fields from the server.
function changeRow({seq, at, kind, memberId, resourceId, version, granted, removed}) {
  if (!Number.isSafeInteger(seq) || seq < 1) throw Error()
  timestamp(at)
  for (const ids of [granted, removed]) {
    if (!Array.isArray(ids) || ids.length > 32 || !ids.every(uuid) || new Set(ids).size !== ids.length)
      throw Error()
  }
  if (granted.some(id => removed.includes(id))) throw Error()
  if (memberId !== null) {
    if (!uuid(memberId) || resourceId !== null || version !== null || granted.length || removed.length ||
        !['invite', 'revoke', 'baseline'].includes(kind)) throw Error()
  } else if (!uuid(resourceId) || !uuid(version) || !['create', 'update', 'delete', 'baseline'].includes(kind)) {
    throw Error()
  }
  return {seq, at, kind, memberId, resourceId, version, granted:[...granted], removed:[...removed]}
}

function auditPage({orgId, data, through, next}, cursor, changes) {
  if (!uuid(orgId) || !Array.isArray(data) || data.length > 100 || !Number.isSafeInteger(through) ||
      through < cursor.after || (cursor.through !== undefined && through !== cursor.through)) throw Error()
  let last = cursor.after
  const rows = data.map(row => {
    const {seq, memberId, resourceId, version, at} = row
    if (!Number.isSafeInteger(seq) || seq <= last || seq > through) throw Error()
    last = seq
    if (changes) return changeRow(row)
    if (!uuid(memberId) || !uuid(resourceId) || !uuid(version)) throw Error()
    timestamp(at)
    return {seq, memberId, resourceId, version, at}
  })
  if (next !== null && (!rows.length || next !== last || next >= through)) throw Error()
  return {orgId, through, next, data:rows}
}

function review(member, snapshot, t, taskSummary, machines, lang) {
  const {members, resources, events, changes} = snapshot
  const people = [member, ...members.filter(m => m.kind === 'guest' && m.sponsorId === member.id)]
  const history = new Map(people.map(m => [m.id, {membership:[], items:new Map()}]))
  const lookup = new Map(resources.map(r => [r.id, r]))
  function itemFor(person, id) {
    if (!person.items.has(id)) person.items.set(id, {assigned:false, grants:[], receipts:[]})
    return person.items.get(id)
  }
  for (const r of resources) {
    for (const id of r.memberIds) {
      const person = history.get(id)
      if (person) itemFor(person, r.id).assigned = true
    }
  }
  for (const event of events) {
    const person = history.get(event.memberId)
    if (person) itemFor(person, event.resourceId).receipts.push(event)
  }
  const rows = (changes ?? []).map(changeRow).sort((a,b) => a.seq - b.seq)
  let last = 0
  for (const row of rows) {
    if (row.seq <= last) throw Error()
    last = row.seq
    if (row.memberId) {
      history.get(row.memberId)?.membership.push(row)
      continue
    }
    for (const action of ['granted','removed']) {
      for (const id of row[action]) {
        const person = history.get(id)
        if (person) itemFor(person, row.resourceId).grants.push({
          action: row.kind === 'baseline' ? 'observed' : action, at:row.at, version:row.version,
        })
      }
    }
  }
  console.log(t('evidence'))
  console.log(t('distinguish'))
  console.log(t(machines ? 'machineEvidence' : 'machineUnavailable'))
  console.log(t(taskSummary ? 'taskEvidence' : 'taskUnknownHistory'))
  for (const m of people) {
    const {membership, items} = history.get(m.id)
    console.log(m === member ? memberName(m,members,t) : t('sponsored') + ' · ' + memberName(m,members,t))
    for (const job of machines || []) if (job.memberId===m.id)
      console.log(machineState(job.state,translator(lang)),job.vaultId,job.environment,job.resourceId,job.version,job.id,
        [job.used,job.released,job.uncertain].join(' / '))
    const usage = taskSummary?.find(row=>row.memberId===m.id)
    if (usage) {
      console.log(t('taskCounts'),[usage.granted,usage.requested,usage.dispatched,usage.uncertain].join(' / '))
      if (usage.lastDispatchAt!==null) console.log(t('lastDispatch'),timestamp(usage.lastDispatchAt))
      for (const job of usage.unresolved)
        console.log(t('unresolvedTask'),job.id,job.action,job.vaultId,job.environment,
          job.resourceId,job.version,timestamp(job.claimedAt),
          job.dispatchAt===null?t('noDispatch'):timestamp(job.dispatchAt))
      for (const job of usage.active)
        console.log(job.state==='claimed' ? t('taskClaimed') : t('taskCancelable')+' · keytomo task cancel',
          job.id, '·', job.action, '·', job.resourceId, '·', timestamp(job.expiresAt))
    }
    if (!membership.some(row => row.kind === 'invite') ||
        (snapshot.changeCount != null && snapshot.changeCount !== rows.length)) console.log(t('unknown'))
    for (const row of membership) {
      const label = row.kind === 'baseline' ? 'observedMember' : row.kind === 'invite' ? 'invited' : 'revoked'
      console.log(t(label), timestamp(row.at))
    }
    console.log(t('linkHistory'))
    if (!items.size) console.log(t('noReceipt'))
    for (const [id, {assigned, grants, receipts}] of items) {
      const r = lookup.get(id)
      console.log(t(receipts.length ? 'rotate' : 'review'), r ? resourceName(r) : t('deleted') + ' ' + id)
      if (assigned) {
        console.log(t('assigned'), t(eligible(m,members) ? 'readable' : 'blocked'))
        for (const g of linked(snapshot.groups ?? [], id))
          if (g.memberIds.includes(m.id)) console.log(t('groups'),groupName(g))
      }
      for (const row of grants) console.log(t(row.action), timestamp(row.at), row.version)
      if (!receipts.length) console.log(t('noReceipt'))
      for (const row of receipts.sort((a,b) => a.at - b.at))
        console.log(t('receipt'), timestamp(row.at), row.version)
    }
  }
}

function showExposure({complete, rows}, members, t) {
  console.log(t('exposure'))
  if (!complete) console.log(t('unknown'))
  if (!rows.length) console.log(t('exposureNone'))
  for (const row of rows) {
    const m = members.find(member => member.id === row.memberId)
    console.log(m ? memberName(m,members,t) : row.memberId)
    const last = [row.lastDeliveryAt,row.lastMachineAt,row.lastTaskAt].filter(at => at !== null)
    if (!last.length) { console.log(t('exposureOnlyGranted')); continue }
    console.log(t('exposureCounts'),[row.deliveries,row.machineStarts,row.taskStarts,row.unfinished].join(' / '))
    console.log(t('exposureLast'),timestamp(Math.max(...last)))
  }
  if (rows.some(row => row.unfinished)) console.log(t('stopUnfinished'))
  console.log(t('exposureLimits'))
}

async function groupAction([verb, id, target], team, snapshot, {t, ask, available, find, fail, confirm}) {
  const {groups, members, resources} = snapshot
  if (!Array.isArray(groups)) fail('failed')
  if (verb === 'group-list') {
    console.log(t('groups'), groups.length)
    for (const group of groups) {
      console.log(groupName(group))
      console.log(t('members'), joined(group.memberIds))
      console.log(t('inactive'), joined(group.memberIds.filter(m => !available(m))))
      console.log(t('resources'), group.resourceIds.length)
      for (const resourceId of group.resourceIds) console.log(resourceName(find(resources,resourceId)))
    }
    return
  }

  const previous = verb === 'group-create' ? null : find(groups,id)
  const label = previous ? previous.label : (await ask(t('label'),true)).trim()
  if (!previous && (!label || label.length > 100 || controls.test(label) || credential.test(label))) fail('invalid')
  console.error(t('groups'),previous ? groupName(previous) : display(label))
  const selected = [...(previous?.memberIds ?? [])]
  const resourceIds = [...(previous?.resourceIds ?? [])]
  function change(ids, adding) {
    if (adding === ids.includes(target)) fail('invalid')
    if (adding) ids.push(target)
    else ids.splice(ids.indexOf(target),1)
  }
  if (verb === 'group-add' || verb === 'group-drop') {
    const member = find(members,target)
    if (verb === 'group-add' && !available(target)) fail('invalid')
    console.error(memberName(member,members,t))
    change(selected,verb === 'group-add')
  } else if (verb === 'group-attach' || verb === 'group-detach') {
    console.error(resourceName(find(resources,target)))
    change(resourceIds,verb === 'group-attach')
  } else if (verb === 'group-delete') {
    console.error(t('deleteGroup'))
    resourceIds.length = 0
  }
  const memberIds = selected.filter(available)
  if (resourceIds.length > 32 || memberIds.length > 32) fail('groupLimit')
  console.error(t('members'), joined(memberIds))
  const inactive = selected.filter(m => !available(m))
  if (inactive.length) console.error(t('inactive'),joined(inactive))
  console.error(t('scope'))
  const impacted = new Set([...(previous?.resourceIds ?? []), ...resourceIds])
  const other = groups.filter(g => g !== previous)
  console.error(t('impact'),impacted.size)
  for (const resourceId of impacted) {
    const r = find(resources,resourceId)
    const before = r.memberIds.filter(available)
    const direct = directIds(r,groups)
    const independent = new Set([...direct, ...groupedIds(other,resourceId)].filter(available))
    const after = new Set(independent)
    if (resourceIds.includes(resourceId)) for (const m of memberIds) after.add(m)
    if (after.size > 32) fail('groupLimit')
    console.error(resourceName(r))
    const dropped = direct.filter(m => !available(m))
    if (dropped.length) console.error(t('drop'),joined(dropped))
    console.error(t('gain'),joined([...after].filter(m => !before.includes(m))))
    console.error(t('lose'),joined(before.filter(m => !after.has(m))))
    const retained = (previous?.memberIds ?? []).filter(m => independent.has(m) &&
      previous.resourceIds.includes(resourceId) && (!memberIds.includes(m) || !resourceIds.includes(resourceId)))
    if (retained.length) console.error(t('retained'),joined(retained))
  }
  if (impacted.size) console.error(t('source'))
  await confirm(verb)
  // The client binds the original object to its last overview. Never reconstruct
  // previous or refresh the snapshot between confirmation and the atomic write.
  if (verb === 'group-delete') {
    await team.removeGroup(previous)
    return previous.id
  }
  const result = await team.putGroup({label,memberIds,resourceIds,previous})
  if (!uuid(result.id) || (previous && result.id !== previous.id)) fail('failed')
  return result.id
}

export async function teamCommand(args, vault, { ask, lang }) {
  const t = translate(lang)
  // Only local, fixed messages can leave this command. Never echo an API error,
  // a failed prompt response, a ciphertext, or any field from the resource body.
  class LocalError extends CliError {}
  const fail = key => { throw new LocalError(t(key)) }
  const confirm = async word => {
    if (await ask(t('confirm') + ' ' + word, true) !== word) fail('cancel')
  }
  if (!validTeamArgs(args)) fail('invalid')
  const [verb, first, second] = args
  const invitation = verb === 'invite'
  if (invitation && !terminal()) fail('tty')
  let issuing = false
  try {
    const team = await vault.team()
    if (verb === 'events' || verb === 'changes') {
      const cursor = {after:Number(first ?? 0), through:second === undefined ? undefined : Number(second)}
      const result = verb === 'changes' ? await team.changesPage(cursor) : await team.eventsPage(cursor)
      console.log(JSON.stringify(auditPage(result, cursor, verb === 'changes')))
      return
    }
    const snapshot = await team.overview({history:verb === 'review' || verb === 'revoke'})
    validate(snapshot)
    const {members, resources, orgId, groups = []} = snapshot
    const find = (rows,id) => rows.find(row => row.id === id) || fail('missing')
    // Compute one recipient snapshot. A deadline passing between two filters
    // must not silently drop a recipient. The server rechecks at write time.
    const activeIds = new Set(members.filter(m => eligible(m, members)).map(m => m.id))
    const available = id => activeIds.has(id)
    const done = id => {
      if (!uuid(id)) fail('failed')
      console.log(t('done'), id)
    }
    if (verb.startsWith('group-')) {
      const id = await groupAction(args,team,snapshot,{t,ask,available,find,fail,confirm})
      if (id) done(id)
      return
    }
    if (verb === 'list') {
      console.log(t('members'))
      for (const m of members) console.log(memberName(m,members,t))
      console.log(t('resources'))
      for (const r of resources) {
        console.log(resourceName(r))
        if (r.directIds !== undefined) console.log(t('direct'),joined(r.directIds))
        for (const group of linked(groups,r.id)) console.log(t('groups'),groupName(group))
        console.log(t('assigned'), r.memberIds.join(' ') || '—')
        console.log(t('readable'), r.memberIds.filter(available).join(' ') || '—')
      }
      return
    }
    if (invitation) {
      const guest = first === 'guest'
      if (guest && (find(members,second).kind !== 'employee' || !available(second))) fail('missing')
      const label = (await ask(t('name'), true)).trim()
      if (!label || label.length > 100 || controls.test(label) || credential.test(label)) fail('invalid')
      let days
      if (guest) {
        console.error(t('sponsor'),memberName(find(members,second),members,t))
        const input = await ask(t('days'), true)
        if (!/^[1-9]\d{0,2}$/.test(input) || Number(input) > 365) fail('invalid')
        days = Number(input)
      }
      await confirm('invite')
      console.error(t('reveal'))
      await confirm('reveal')
      if (!terminal()) fail('tty')
      issuing = true
      const {id, link} = await team.invite({
        label, kind:first, sponsorId:guest ? second : null,
        expiresAt:guest ? Date.now() + days * 86400000 : null,
      })
      if (new URL(vault.origin).origin !== vault.origin) fail('lost')
      const prefix = vault.origin + '/team'
      const parsed = typeof link === 'string' && link.startsWith(prefix) && parseMemberLink(link.slice(prefix.length))
      if (!parsed || parsed.orgId !== orgId || parsed.memberId !== id || !terminal()) fail('lost')
      // Never send the bearer link through stdout, console logging or a file.
      process.stderr.write(link + '\n')
      done(id)
      return
    }
    if (verb === 'review' || verb === 'revoke') {
      const member = find(members,first)
      let tasks
      if (team.taskReview) {
        try { tasks=await team.taskReview(first,members.filter(m=>m.id===first || m.sponsorId===first)) }
        catch { /* Old servers must not appear to have zero activity. */ }
      }
      let machines
      try { machines=await team.machineReview(first,members.filter(m=>m.id===first || m.sponsorId===first)) }
      catch { /* Report unavailable history explicitly. */ }
      review(member,snapshot,t,tasks,machines,lang)
      if (verb === 'review') return
      if (!member.active) fail('missing')
      console.error(t('revoke'),member.id)
      await confirm('revoke')
      await team.revoke(first)
      done(first)
      return
    }
    if (verb === 'exposure') {
      const r = resources.find(row => row.id === first)
      console.log(r ? resourceName(r) : t('deleted') + ' ' + first)
      showExposure(await team.exposure(first),members,t)
      return
    }
    const previous = verb === 'create' ? null : find(resources,first)
    if (previous) console.error(resourceName(previous))
    if (verb === 'emergency') {
      for (const group of linked(groups,first)) console.error(t('groups'),groupName(group))
      console.error(t('lose'),joined(previous.memberIds.filter(available)))
      console.error(t('emergency'))
      await confirm('emergency')
      await team.stop(previous)
      done(first)
      console.log(t('stopped'))
      // Read this after the stop, so a delivery that raced it is included. The
      // stop has succeeded, so a failed report must not read as a failed stop.
      let report
      try { report = await team.exposure(first) } catch { /* Reported below. */ }
      try {
        if (report) showExposure(report,members,t)
        else console.log(t('exposureUnavailable'))
      } catch { console.log(t('exposureUnavailable')) }
      console.log(t('stoppedNext'))
      return
    }
    if (verb === 'remove') {
      const attachments = linked(groups,first)
      if (attachments.length) {
        for (const group of attachments) console.error(groupName(group))
        fail('detachFirst')
      }
      console.error(t('remove'), t('source'))
      await confirm('remove')
      await team.remove(previous)
      done(first)
      return
    }
    const recipients = previous ? directIds(previous,groups) : []
    const inherited = previous ? groupedIds(groups,previous.id) : []
    if ((verb === 'deny' || verb === 'grant') && inherited.includes(second)) {
      for (const g of linked(groups,first)) if (g.memberIds.includes(second)) console.error(groupName(g))
      fail('viaGroup')
    }
    const inactive = recipients.filter(id => !available(id))
    if (inactive.length && verb !== 'deny') fail('denyFirst')
    const memberIds = recipients.filter(available)
    if (verb === 'grant' || verb === 'deny') {
      const member = find(members,second)
      console.error(memberName(member,members,t))
      if (verb === 'grant') {
        if (!available(second) || recipients.includes(second) || recipients.length >= 32) fail('invalid')
        console.error(t('grant'))
        memberIds.push(second)
      } else {
        if (!recipients.includes(second)) fail('missing')
        const additional = inactive.filter(id => id !== second)
        if (additional.length) console.error(t('drop'),additional.join(' '))
        if (memberIds.includes(second)) memberIds.splice(memberIds.indexOf(second),1)
      }
    }
    const readers = [...new Set([...memberIds,...inherited.filter(available)])]
    if (readers.length > 32) fail('groupLimit')
    let vaultId = previous?.vaultId, environment = previous?.environment
    if (!previous) {
      console.error(t('owner'))
      vaultId = await ask(t('project'),true)
      environment = await ask(t('environment'),true)
      if (![vaultId, environment].every(s => scope(s) && !credential.test(s))) fail('invalid')
      console.error(display(vaultId),display(environment))
    }
    const fields = previous ? structuredClone(await team.read(previous)) : []
    if (['create','set','unset'].includes(verb)) {
      const key = await ask(t('variable'),true)
      if (!key.trim() || key.length > 512 || controls.test(key)) fail('invalid')
      const indexes = fields.flatMap(([k],i) => k === key ? [i] : [])
      if (indexes.length > 1) fail('missing')
      if (verb === 'unset') {
        if (!indexes.length) fail('missing')
        if (fields.length === 1) fail('last')
        fields.splice(indexes[0],1)
      } else {
        if (fields.length >= 512 && !indexes.length) fail('invalid')
        console.error(t(indexes.length ? 'replace' : 'append'))
        const value = await ask(t('value'),true)
        if (!value.length || /[\r\n]/.test(value)) fail('invalid')
        if (await ask(t('repeat'),true) !== value) fail('mismatch')
        if (indexes.length) fields[indexes[0]][1] = value
        else fields.push([key,value])
      }
    }
    if (inherited.length) console.error(t('direct'),joined(memberIds))
    console.error(t('remaining'),joined(readers))
    if (previous) console.error(t('source'))
    await confirm(verb)
    const result = await team.put({vaultId,environment,fields,memberIds,previous})
    done(result.id)
  } catch (error) {
    if (error instanceof LocalError) throw error
    fail(issuing ? 'lost' : 'failed')
  }
}
