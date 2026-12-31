import { locale, t } from './i18n.js'

const tr = (en,zh,ja) => locale === 'ja' ? ja : locale === 'zh-CN' ? zh : en
export const teamTitle = () => tr('Team access','团队访问','チームアクセス')

const tasksPath = '/v1/team/tasks'
const taskId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const scope = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)
const operation = value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value)
const timestamp = value => Number.isSafeInteger(value) && value >= 0 && value <= 253402300799999
const taskState = () => ({
  ready:tr('Available to request','可申请','申請可能'),
  requested:tr('Awaiting approval','等待批准','承認待ち'),
  claimed:tr('Claimed','已接手','引き受け済み'),
  succeeded:tr('Succeeded','已成功','成功'),
  stopped:tr('Not started','未启动','未起動'),
  failed:tr('Failed','已失败','失敗'),
  canceled:tr('Canceled','已取消','キャンセル済み'),
  expired:tr('Expired','已过期','期限切れ'),
  invalid:tr('No longer valid','已失效','無効'),
  unknown:tr('Outcome unknown','结果未知','結果不明'),
})
function requireTask(ok) {
  if (!ok) throw Error('服务异常')
}
function taskSnapshot(snapshot, result) {
  const {orgId,members,groups,resources}=snapshot
  const unique = rows => Array.isArray(rows) && rows.every(row=>taskId(row?.id)) &&
    new Set(rows.map(row=>row.id)).size === rows.length
  const ids = rows => Array.isArray(rows) && rows.length<=32 && rows.every(taskId) &&
    new Set(rows).size === rows.length
  requireTask(taskId(orgId) && unique(members) && unique(resources) && unique(groups))
  requireTask(resources.every(r=>taskId(r.version) && scope(r.vaultId) && scope(r.environment) &&
    ids(r.memberIds) && (r.directIds === undefined || ids(r.directIds))))
  requireTask(groups.every(g=>ids(g.resourceIds) && ids(g.memberIds)))
  requireTask(members.every(m=>typeof m.label==='string' && m.label.trim() && m.label.length<=100 &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(m.label)))
  if (!result) return
  const keys=['id','memberId','resourceId','version','vaultId','environment','action','state',
    'createdAt','expiresAt','requestedAt','claimedAt','finishedAt']
  requireTask(result.orgId===orgId && Object.keys(result).length===2 &&
    unique(result.tasks) && result.tasks.length<=200)
  const states=taskState()
  for (const row of result.tasks) {
    requireTask(Object.keys(row).length===keys.length && keys.every(k=>Object.hasOwn(row,k)) &&
      taskId(row.memberId) && taskId(row.resourceId) && taskId(row.version) && scope(row.vaultId) &&
      scope(row.environment) && operation(row.action) && typeof row.state==='string' && Object.hasOwn(states,row.state))
    requireTask(timestamp(row.createdAt) && timestamp(row.expiresAt) && row.expiresAt>row.createdAt &&
      row.expiresAt-row.createdAt<=3600000)
    let previous=row.createdAt
    for (const value of [row.requestedAt,row.claimedAt,row.finishedAt]) {
      if (value===null) continue
      requireTask(timestamp(value) && value>=previous)
      previous=value
    }
    const claimed=['claimed','unknown','succeeded','failed','stopped'].includes(row.state)
    requireTask((row.claimedAt!==null)===claimed &&
      (row.finishedAt!==null)===['succeeded','failed','canceled','stopped'].includes(row.state))
    if (row.state==='ready') requireTask(row.requestedAt===null)
    if (row.state==='requested' || claimed) requireTask(row.requestedAt!==null)
    if (row.requestedAt!==null) requireTask(row.requestedAt<row.expiresAt)
    if (claimed) requireTask(row.claimedAt<row.expiresAt)
  }
}
function canRequest(snapshot,resource,member) {
  const now=Date.now()
  const live=m=>m?.active===true && (m.expiresAt===null || (timestamp(m.expiresAt) && m.expiresAt>now))
  const staff=m=>live(m) && m.kind==='employee' && m.sponsorId===null
  if (!resource || !live(member) || !(staff(member) ||
    (member.kind==='guest' && member.expiresAt!==null &&
      staff(snapshot.members.find(m=>m.id===member.sponsorId))))) return false
  return !resource.memberIds.includes(member.id) && !resource.directIds?.includes(member.id) &&
    !snapshot.groups.some(g=>g.resourceIds.includes(resource.id) && g.memberIds.includes(member.id))
}

const machinePath='/v1/team/machines'
const machineStates=()=>({
  active:tr('Active','有效','有効'),
  revoked:tr('Revoked','已撤销','無効化済み'),
  expired:tr('Expired','已过期','期限切れ'),
  invalid:tr('No longer valid','已失效','無効'),
  exhausted:tr('No runs left','次数已用完','残り回数なし'),
  running:tr('Run in progress','执行中','実行中'),
  unknown:tr('Outcome unknown','结果未知','結果不明'),
})
const runStates=()=>({
  claimed:tr('Claimed','已接手','引き受け済み'),
  started:tr('Start authorized','已允许启动','起動を許可'),
  stopped:tr('Not started','未启动','未起動'),
  succeeded:tr('Succeeded','已成功','成功'),
  failed:tr('Failed','已失败','失敗'),
  unknown:tr('Outcome unknown','结果未知','結果不明'),
})
function exactMachineShape(value,keys) {
  return value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k))
}
function machineList(result,orgId) {
  requireTask(exactMachineShape(result,['orgId','grants']) && taskId(orgId) && result.orgId===orgId &&
    Array.isArray(result.grants) && result.grants.length<=200)
  const seen=new Set(), states=machineStates()
  for(const row of result.grants) {
    requireTask(exactMachineShape(row,['id','memberId','resourceId','version','vaultId','environment','action',
      'createdAt','expiresAt','limit','used','state']) &&
      taskId(row.id) && !seen.has(row.id) && taskId(row.memberId) && taskId(row.resourceId) &&
      taskId(row.version) && scope(row.vaultId) && scope(row.environment) && operation(row.action) &&
      timestamp(row.createdAt) && timestamp(row.expiresAt) && row.expiresAt>row.createdAt &&
      row.expiresAt-row.createdAt<=43200*60000 && Number.isInteger(row.limit) && row.limit>=1 && row.limit<=100 &&
      Number.isInteger(row.used) && row.used>=0 && row.used<=row.limit &&
      typeof row.state==='string' && Object.hasOwn(states,row.state))
    seen.add(row.id)
  }
  return result.grants
}
function machineRuns(result,orgId,id) {
  requireTask(exactMachineShape(result,['orgId','id','runs']) && result.orgId===orgId && result.id===id &&
    Array.isArray(result.runs) && result.runs.length<=100)
  const seen=new Set(), states=runStates()
  for(const row of result.runs) {
    requireTask(exactMachineShape(row,['id','claimedAt','startedAt','finishedAt','state']) &&
      taskId(row.id) && !seen.has(row.id) && typeof row.state==='string' && Object.hasOwn(states,row.state) &&
      timestamp(row.claimedAt) && (row.startedAt===null || (timestamp(row.startedAt) && row.startedAt>=row.claimedAt)) &&
      (row.finishedAt===null || (timestamp(row.finishedAt) && row.finishedAt>=(row.startedAt ?? row.claimedAt))) &&
      (row.finishedAt!==null)===['succeeded','failed','stopped'].includes(row.state))
    if (row.state==='claimed') requireTask(row.startedAt===null)
    if (['started','succeeded','failed'].includes(row.state)) requireTask(row.startedAt!==null)
    seen.add(row.id)
  }
  return result.runs
}

export function setupTeam({element:el, view, button, field, submit, say, clear, ask, getVault}) {
  const staff = () => tr('Member','成员','メンバー')
  const guest = () => tr('Guest','访客','ゲスト')
  const add = () => tr('Add member','添加成员','メンバー追加')
  const addSecret = () => tr('New variable','新增变量','変数を追加')
  const cancel = () => tr('Back to team','返回团队','一覧に戻る')
  const grantTitle = () => tr('Who can read this value?','谁能查看这个值？','閲覧を許可する人')
  const resourceName = r => r.vaultId+' / '+r.environment+' · '+r.id.slice(0,8)
  const memberName = m => m.label+' · '+m.id.slice(0,8)
  function eligible(m,members) {
    const current = x => x?.active && (!x.expiresAt || x.expiresAt>Date.now())
    return current(m) && (m.kind === 'employee' || current(members.find(x=>x.id===m.sponsorId)))
  }
  function select(form,label,items) {
    const wrapper=el('label',label)
    const picker=el('select')
    for (const [value,name] of items) picker.add(new Option(name,value))
    wrapper.append(picker)
    form.append(wrapper)
    return picker
  }

  const logTitle = () => tr('Access log','访问日志','アクセス履歴')
  async function activity(team, deliveries=false, cursor={after:0}, earlier=[]) {
    const {main,live}=view(logTitle())
    const state=await team.overview({history:false})
    if (!live()) return
    const page = await (deliveries ? team.eventsPage(cursor) : team.changesPage(cursor))
    if (!live()) return
    if (page.orgId !== state.orgId) throw Error('数据已变更，请刷新')
    const names=new Map(state.members.map(m=>[m.id,memberName(m)]))
    const scopes=new Map(state.resources.map(r=>[r.id,resourceName(r)]))
    const name = id => names.get(id) || id
    const actions={
      invite:tr('Member invited','邀请成员','招待'),
      revoke:tr('Member link revoked','撤销成员链接','リンクを無効化'),
      baseline:tr('First seen at migration','迁移时首次记录','移行時に初めて確認'),
      create:tr('Variable added','新增变量','変数を追加'),
      update:tr('Variable or access changed','更新变量或权限','変数または権限を更新'),
      delete:tr('Variable deleted','删除变量','変数を削除'),
      delivery:tr('Ciphertext delivered','交付密文','暗号化データを配信'),
    }
    const toolbar=el('div',null,{className:'teamActions'})
    for (const [mode,label] of [[false,tr('Changes','授权变更','権限変更')],[true,tr('Deliveries','交付记录','配信履歴')]]) {
      const filter=button(label,()=>activity(team,mode),mode===deliveries?'primary':'')
      filter.setAttribute('aria-pressed',String(mode===deliveries))
      toolbar.append(filter)
    }
    main.append(toolbar,el('p',deliveries ? tr('Delivery is not proof of decryption.',
      '已交付密文不能证明对方已解密。','配信されても復号されたとは限りません。') :
      tr('Assignments do not prove that a value was read. Migration times are observation times.',
        '授权不代表已经读取。迁移记录只反映当时观察到的状态。','割り当ては閲覧の証明ではありません。移行時刻は確認時点です。')))
    if (!page.data.length) main.append(el('p',tr('No records','暂无记录','記録はありません')))
    for (const entry of page.data) {
      const card=el('div',null,{className:'shelfRow'})
      card.append(el('strong','#'+entry.seq+' · '+actions[entry.kind || 'delivery']),
        el('small',new Date(entry.at).toLocaleString(locale)))
      if (entry.memberId) card.append(el('small',name(entry.memberId)))
      if (entry.resourceId) card.append(el('small',(scopes.get(entry.resourceId) || entry.resourceId)+' · '+entry.version.slice(0,8)))
      if (entry.granted?.length) card.append(el('small',
        (entry.kind==='baseline'?tr('Observed','当时已配置','確認済み'):tr('Granted','授予','追加'))+' · '+entry.granted.map(name).join(', ')))
      if (entry.removed?.length) card.append(el('small',tr('Removed','移除','削除')+' · '+entry.removed.map(name).join(', ')))
      main.append(card)
    }
    const go = (after, stack) => activity(team,deliveries,{after,through:page.through},stack)
    if (earlier.length) main.append(button(tr('Previous page','上一页','前のページ'),()=>go(earlier.at(-1),earlier.slice(0,-1))))
    if (page.next!==null) main.append(button(tr('Next page','下一页','次のページ'),()=>go(page.next,[...earlier,cursor.after])))
    main.append(button(cancel(),home))
  }

  const newGroup = () => tr('New reader group','新建读者组','閲覧グループを作成')
  function readerGroup(team,snapshot,previous=null) {
    const {main,live,v}=view(previous?.label || newGroup())
    const {members,resources,groups}=snapshot
    const form=el('form')
    const label=field(form,tr('Group name','组名','グループ名'),'text',{
      maxLength:100,value:previous?.label || '',spellcheck:false,
    })
    const readers=members.filter(m=>eligible(m,members))
    function choices(title,items,selection,titled) {
      const box=el('fieldset',null,{className:'teamChoices'})
      box.append(el('legend',title))
      const checked=[]
      for (const item of items) {
        const line=el('label',null,{className:'shareChoice'})
        const control=el('input',null,{type:'checkbox', checked:selection.includes(item.id)})
        line.append(control,el('span',titled(item)))
        box.append(line)
        checked.push([item.id,control])
      }
      form.append(box)
      return ()=>checked.filter(([,c])=>c.checked).map(([id])=>id)
    }
    const selectedMembers=choices(tr('Readers','组内读者','閲覧者'),readers,previous?.memberIds || [],memberName)
    const selectedItems=choices(tr('Variables','关联变量','変数'),resources,previous?.resourceIds || [],resourceName)
    const confirmUpdate=async (remove=false)=>{
      if (!live()) return
      const memberIds=remove?[]:selectedMembers()
      const resourceIds=remove?[]:selectedItems()
      const groupName=remove?previous.label:label.value.trim()
      if (!groupName || memberIds.length>32 || resourceIds.length>32)
        return say(tr('Enter a group name and choose at most 32 readers and 32 variables.',
          '请填写组名，最多选择 32 个成员和 32 个变量。','名前を入力し、閲覧者と変数を各32件以内にしてください。'))
      const affected=new Set([...resourceIds,...(previous?.resourceIds || [])])
      const summaries=[]
      for(const resource of resources.filter(r=>affected.has(r.id))) {
        const otherGroups=groups.filter(g=>g!==previous && g.resourceIds.includes(resource.id))
        const remains=new Set([...(resource.directIds ?? resource.memberIds),
          ...otherGroups.flatMap(g=>g.memberIds),...(resourceIds.includes(resource.id)?memberIds:[])])
        const list=readers.filter(m=>remains.has(m.id))
        if (list.length>32) return say(tr('Too many readers for this variable','变量读者超过 32 人','この変数の閲覧者が多すぎます')+' · '+resourceName(resource))
        summaries.push(resourceName(resource)+' → '+(list.map(memberName).join(', ') || tr('Owner only','仅所有者','所有者のみ')))
      }
      clear()
      const message=tr('Readers after saving, including direct access and other groups. Rotate any exposed values separately.',
        '保存后仍可读取的成员如下，含直接授权和其他组。已泄露的值仍需另行轮换。',
        '保存後の閲覧者です。直接の許可と他グループも含みます。取得済みの値は別途更新してください。')
      ask((remove?removeGroupLabel():t('save'))+' · '+groupName,[message,...summaries].join('\n'),async()=>{
        if (v!==getVault()) return
        if (remove) await team.removeGroup(previous)
        else await team.putGroup({label:groupName,memberIds,resourceIds,previous})
        if (v===getVault()) await home()
      })
    }
    submit(form,t('save'),()=>confirmUpdate())
    main.append(form,button(cancel(),home))
    if (previous) main.append(button(removeGroupLabel(),()=>confirmUpdate(true),'danger'))
  }
  const removeGroupLabel=()=>tr('Delete reader group','删除读者组','閲覧グループを削除')
  const manageTasks=()=>tr('One-time tasks','一次性任务','一度限りのタスク')
  const refreshTasks=()=>tr('Refresh tasks','刷新任务','タスクを更新')
  const cancelTask=()=>tr('Cancel task','取消任务','タスクをキャンセル')
  const pending=new WeakSet()
  const taskHint=()=>tr(
    'A grant lets a member request one action. Bind and approve it locally with the CLI on a trusted computer. Once claimed, it cannot be canceled.',
    '授权只允许成员申请一次操作。请在可信机器上用命令行完成本机绑定和批准。接手后无法取消。',
    '許可されたメンバーは操作を1回だけ申請できます。信頼できる端末のCLIで紐付けと承認を行ってください。引き受け後はキャンセルできません。')
  const changed=()=>tr('Access or task changed. Refresh before continuing.',
    '权限或任务有变，请刷新核对。','権限またはタスクが変わりました。更新して確認してください。')
  const working=()=>tr('Saving…','正在保存…','保存中…')
  function taskSummary(task,person) {
    const box=el('div',null,{className:'ownerTaskSummary'})
    box.append(el('strong',task.action),el('span',task.vaultId+' / '+task.environment),
      el('span',(person?.label || staff())+' · '+task.memberId),
      el('small',tr('Variable','变量','変数')+' · '+task.resourceId),
      el('small',tr('Version','版本','バージョン')+' · '+task.version),
      el('small',tr('Task','任务','タスク')+' · '+task.id))
    return box
  }
  function taskTime(row) {
    const text=[]
    for(const [key,title] of [
      ['createdAt',tr('Created','创建','作成')],['expiresAt',tr('Expires','截止','期限')],
      ['requestedAt',tr('Requested','申请','申請')],['claimedAt',tr('Claimed','接手','引き受け')],
      ['finishedAt',tr('Finished','结束','終了')],
    ]) if (row[key]!=null) text.push(title+' · '+new Date(row[key]).toLocaleString(locale))
    return text.join('\n')
  }
  function reviewTask(team,snapshot,task,minutes) {
    const grant=minutes!==undefined
    const title=grant?tr('Confirm grant','确认授权','許可を確定'):tr('Confirm cancellation','确认取消','キャンセルを確定')
    const {v,main,live}=view(title)
    main.append(el('p',taskHint()),taskSummary(task,snapshot.members.find(m=>m.id===task.memberId)))
    main.append(el('small',grant
      ? tr('Minutes to request and claim','申请和接手有效分钟数','申請と引き受けの有効時間（分）')+' · '+minutes
      : taskState()[task.state]+'\n'+taskTime(task),{className:'ownerTaskTimes'}))
    const status=el('p',null,{role:'status'})
    const back=button(manageTasks(),()=>taskManager(team))
    let sent=false
    const confirm=button(title,async event=>{
      if (!event.isTrusted || !live() || sent || pending.has(v)) return
      sent=true
      pending.add(v)
      confirm.hidden=true
      back.disabled=true
      status.textContent=working()
      let started=false
      try {
        let suffix='', body, headers
        if (grant) {
          // Recheck metadata only. The server checks eligibility again in the write.
          const latest=await team.overview({history:false})
          if (!live()) return
          taskSnapshot(latest)
          const resource=latest.resources.find(r=>r.id===task.resourceId)
          const member=latest.members.find(m=>m.id===task.memberId)
          requireTask(latest.orgId===snapshot.orgId && canRequest(latest,resource,member) &&
            resource.vaultId===task.vaultId && resource.environment===task.environment &&
            resource.version===task.version && member.label===snapshot.members.find(m=>m.id===task.memberId)?.label)
          const {id,memberId,resourceId,version,action}=task
          body={id,memberId,resourceId,version,action,expiresAt:Date.now()+minutes*60000}
        } else {
          requireTask(['ready','requested'].includes(task.state) && task.expiresAt>Date.now())
          suffix='/'+task.id+'/cancel'
          headers={'if-match':task.version}
        }
        if (!live()) return
        started=true
        const result=await v.request(tasksPath+suffix,'POST',body,headers)
        requireTask(result?.ok===true && Object.keys(result).length===1)
      } catch (error) {
        if (!live()) return
        status.textContent=!started || error?.httpStatus===409 ? changed() :
          tr('Result unconfirmed. Refresh and check this task ID before taking any further action.',
            '结果未确认。请刷新并核对这条任务编号，勿重复提交。',
            '結果が未確認です。再送せず、更新してこのタスクIDを確認してください。')
        back.textContent=refreshTasks()
        return
      } finally {
        pending.delete(v)
        if (live()) back.disabled=false
      }
      if (live()) await taskManager(team,grant?tr('Task granted','授权成功','許可しました'):tr('Task canceled','任务已取消','キャンセルしました'))
    },grant?'primary':'danger')
    main.append(status,back,confirm)
    back.focus()
  }
  function grantForm(main,live,team,snapshot) {
    const form=el('form',null,{className:'ownerTaskGrant',autocomplete:'off'})
    form.onsubmit=event=>event.preventDefault()
    const project=select(form,tr('Project and environment','项目和环境','プロジェクトと環境'),
      [['','—'],...snapshot.resources.map(r=>[r.id,r.vaultId+' / '+r.environment+' · '+r.id])])
    const member=select(form,tr('Requester','申请人','申請者'),[])
    project.required=member.required=true
    project.name='resourceId'
    member.name='memberId'
    const action=field(form,tr('Action name','操作名','操作名'),'text',{
      name:'action',maxLength:48,placeholder:'check-status',spellcheck:false,autocapitalize:'off',
    })
    form.append(el('small',tr('Start with a lowercase letter. Use up to 48 lowercase letters, digits or hyphens.',
      '小写英文字母开头，限小写字母、数字和短横线，最多 48 个字符。',
      '小文字の英字で始め、英小文字、数字、ハイフンで48文字以内にしてください。')))
    const minutes=field(form,tr('Valid for (minutes)','有效期（分钟）','有効時間（分）'),'number',{
      name:'minutes',min:1,max:60,step:1,value:'10',
    })
    const note=el('p',null,{role:'status'})
    const selected=()=>snapshot.resources.find(r=>r.id===project.value)
    const review=button(tr('Review grant','核对授权','許可内容を確認'),event=>{
      if (!event.isTrusted || !live() || !form.reportValidity()) return
      const r=selected(), m=snapshot.members.find(m=>m.id===member.value)
      if (!canRequest(snapshot,r,m)) return say(changed())
      if (!operation(action.value) || !/^(?:[1-9]|[1-5][0-9]|60)$/.test(minutes.value)) {
        const invalid=operation(action.value)?minutes:action
        invalid.focus()
        return say(tr('Check the action name and duration.','请核对操作名和有效期。','操作名と有効時間を確認してください。'))
      }
      reviewTask(team,snapshot,{id:crypto.randomUUID(),memberId:m.id,resourceId:r.id,version:r.version,
        vaultId:r.vaultId,environment:r.environment,action:action.value},Number(minutes.value))
    },'primary')
    project.onchange=()=>{
      const r=selected()
      const candidates=snapshot.members.filter(m=>canRequest(snapshot,r,m))
      member.replaceChildren(new Option('—',''),...candidates.map(m=>new Option(m.label+' · '+m.id,m.id)))
      member.disabled=review.disabled=!candidates.length
      note.textContent=r && !candidates.length
        ? tr('No eligible requester. Choose an active member without direct or group access to this variable.',
          '暂无符合条件的申请人。只允许未直接或通过组读取此变量的有效成员。',
          '対象者がいません。直接またはグループ経由の閲覧権限がない有効なメンバーのみ選べます。') : ''
    }
    project.onchange()
    form.append(note,review)
    main.append(form)
  }
  async function taskManager(team,notice='') {
    const {v,main,live}=view(manageTasks())
    const status=el('p',notice,{role:'status'})
    const toolbar=el('div',null,{className:'teamActions'})
    const reload=button(refreshTasks(),()=>taskManager(team))
    toolbar.append(reload,button(cancel(),home))
    main.append(toolbar,status)
    if (pending.has(v)) { status.textContent=working(); return }
    let result,snapshot
    try {
      result=await v.request(tasksPath)
      if (!live()) return
      snapshot=await team.overview({history:false})
      if (!live()) return
      requireTask(result)
      taskSnapshot(snapshot,result)
    } catch (error) {
      if (live()) status.textContent=error?.httpStatus===404
        ? tr('This server does not support tasks yet.','当前服务尚不支持任务。','サーバーがタスクに対応していません。')
        : tr('Cannot verify tasks. Refresh to check again.','无法核对任务，请刷新。','タスクを確認できません。更新してください。')
      return
    }
    main.append(el('p',taskHint()))
    grantForm(main,live,team,snapshot)
    main.append(el('h3',tr('Recent tasks (up to 200)','最近任务（最多 200 条）','最近のタスク（最大200件）')))
    if (!result.tasks.length) main.append(el('p',tr('No tasks yet','暂无任务','タスクはありません')))
    const names=new Map(snapshot.members.map(m=>[m.id,m]))
    const states=taskState()
    for (const row of result.tasks) {
      const card=el('section',null,{className:'ownerTask'})
      const state=el('strong',states[row.state],{className:'ownerTaskState'})
      card.append(state,taskSummary(row,names.get(row.memberId)),el('small',taskTime(row),{className:'ownerTaskTimes'}))
      if (['ready','requested'].includes(row.state) && row.expiresAt>Date.now()) {
        card.append(button(cancelTask(),event=>{
          if (!event.isTrusted || !live() || pending.has(v)) return
          if (row.expiresAt<=Date.now()) return say(changed())
          reviewTask(team,snapshot,row)
        },'danger'))
      }
      main.append(card)
    }
  }

  const machinesTitle=()=>tr('Scheduled tasks','定时任务','定期タスク')
  const machineRefresh=()=>tr('Refresh grants','刷新授权','許可を更新')
  const revokeMachine=()=>tr('Revoke grant','撤销授权','許可を取り消す')
  const machineHistory=()=>tr('Run history','执行历史','実行履歴')
  const uncertainRun=()=>tr(
    'Check the target service before running again. A missing result does not mean the job failed.',
    '未收到结果不代表执行失败。再次运行前，请先核对目标服务。',
    '結果が届かなくても失敗とは限りません。再実行する前に対象サービスを確認してください。')
  const machineError=error=>error?.httpStatus===404
    ? tr('Scheduled tasks are unavailable on this server.','当前服务不支持定时任务或记录已不可用。','このサーバーでは定期タスクまたは履歴を利用できません。')
    : tr('Cannot verify this list. Refresh to check again.','无法核对记录，请刷新。','履歴を確認できません。更新してください。')
  const when=value=>new Date(value).toLocaleString(locale)
  function machineButton(label,live,action,style) {
    return button(label,event=>{
      if (event.isTrusted && live()) return action()
    },style)
  }
  function machineCard(grant,people) {
    const card=el('section',null,{className:'machineCard'})
    const person=people.get(grant.memberId)
    const identity=id=>(people.get(id)?.label || tr('Unavailable','不可用','利用不可'))+' · '+id
    const status=grant.state==='active' && grant.expiresAt<=Date.now()?'expired':grant.state
    card.append(el('strong',machineStates()[status],{className:'machineState'}),
      el('h3',grant.action,{className:'machineName'}),
      el('strong',grant.vaultId+' / '+grant.environment),
      el('small',staff()+' · '+identity(grant.memberId)))
    if (person?.kind==='guest')
      card.append(el('small',tr('Sponsor','担保人','保証人')+' · '+identity(person.sponsorId)))
    card.append(el('small',tr('Runs remaining','剩余次数','残り回数')+' · '+(grant.limit-grant.used)+' / '+grant.limit),
      el('small',tr('Expires','到期时间','有効期限')+' · '+when(grant.expiresAt)),
      el('small',tr('Grant ID','授权编号','許可ID')+' · '+grant.id))
    if (grant.state==='unknown') card.append(el('p',uncertainRun(),{className:'machineWarning'}))
    const binding=el('details')
    binding.append(el('summary',tr('Variable and version','变量和版本','変数とバージョン')),
      el('small',tr('Variable','变量','変数')+' · '+grant.resourceId),
      el('small',tr('Version','版本','バージョン')+' · '+grant.version),
      el('small',tr('Created','创建时间','作成日時')+' · '+when(grant.createdAt)))
    card.append(binding)
    return card
  }
  async function showRuns(team,orgId,grant,people) {
    const {v,main,live}=view(machineHistory())
    const status=el('p',tr('Loading history…','正在加载历史…','履歴を読み込み中…'),{role:'status'})
    main.append(machineButton(machinesTitle(),live,()=>machineManager(team)),
      machineButton(tr('Refresh history','刷新历史','履歴を更新'),live,()=>showRuns(team,orgId,grant,people)),
      status)
    let runs
    try {
      const result=await v.request(machinePath+'/'+grant.id+'/runs')
      if (!live()) return
      runs=machineRuns(result,orgId,grant.id)
    } catch (error) {
      if (live()) status.textContent=machineError(error)
      return
    }
    status.textContent=runs.length ? tr('Up to 100 runs','最多显示 100 条执行记录','最大100件の実行履歴') :
      tr('No recorded runs','暂无执行记录','実行記録はありません')
    // Display the immutable grant identity, not the previous screen’s remaining count.
    main.append(el('strong',grant.action+' · '+grant.vaultId+' / '+grant.environment),
      el('small',tr('Grant ID','授权编号','許可ID')+' · '+grant.id),
      el('small',(people.get(grant.memberId)?.label || staff())+' · '+grant.memberId))
    const states=runStates()
    for(const run of runs) {
      const row=el('section',null,{className:'machineCard'})
      row.append(el('strong',states[run.state],{className:'machineState'}),
        el('small',tr('Run ID','执行编号','実行ID')+' · '+run.id))
      for (const [key,name] of [
        ['claimedAt',tr('Claimed','接手时间','引き受け日時')],
        ['startedAt',tr('Start authorized','允许启动时间','起動許可日時')],
        ['finishedAt',tr('Finished','结束时间','終了日時')],
      ]) if (run[key]!==null) row.append(el('small',name+' · '+when(run[key])))
      if (run.state==='unknown') row.append(el('p',uncertainRun(),{className:'machineWarning'}))
      main.append(row)
    }
  }
  function reviewMachine(team,grant,people) {
    const title=tr('Confirm revocation','确认撤销','取り消しを確定')
    const {v,main,live}=view(title)
    const status=el('p',null,{role:'status'})
    const back=machineButton(machinesTitle(),live,()=>machineManager(team))
    let sent=false
    const confirm=machineButton(title,live,async()=>{
      if (sent || pending.has(v)) return
      sent=true
      pending.add(v)
      confirm.hidden=true
      back.disabled=true
      status.textContent=working()
      try {
        const result=await v.request(machinePath+'/'+grant.id+'/revoke','POST',undefined,{'if-match':grant.version})
        requireTask(exactMachineShape(result,['ok']) && result.ok===true)
      } catch (error) {
        if (live()) {
          status.textContent=error?.httpStatus===409 ? changed() :
            tr('Revocation unconfirmed. Refresh and check the grant ID. Do not submit again.',
              '撤销结果未确认。请刷新并核对授权编号，勿重复提交。',
              '取り消し結果は未確認です。再送せず、更新して許可IDを確認してください。')
          back.textContent=machineRefresh()
        }
        return
      } finally {
        pending.delete(v)
        if (live()) back.disabled=false
      }
      if (live()) await machineManager(team,tr('Grant revoked','已撤销授权','許可を取り消しました'))
    },'danger')
    main.append(machineCard(grant,people),el('p',tr(
      'Revoke this grant? Future runs will be blocked. A program that already started may keep running.',
      '撤销这项授权后，后续任务将无法启动。已经启动的程序可能继续运行。',
      'この許可を取り消しますか？今後の起動は拒否されます。すでに起動した処理は続く場合があります。')),
      status,back,confirm)
    back.focus()
  }
  async function machineManager(team,notice='') {
    const {v,main,live}=view(machinesTitle())
    const status=el('p',notice,{role:'status'})
    main.append(machineButton(machineRefresh(),live,()=>machineManager(team)),
      machineButton(cancel(),live,home),status)
    if (pending.has(v)) { status.textContent=working(); return }
    let rows,snapshot
    try {
      const response=await v.request(machinePath)
      if (!live()) return
      snapshot=await team.overview({history:false})
      if (!live()) return
      taskSnapshot(snapshot)
      requireTask(snapshot.members.every(m=>m.kind==='employee' ? m.sponsorId===null :
        m.kind==='guest' && taskId(m.sponsorId)))
      rows=machineList(response,snapshot.orgId)
    } catch (error) {
      if (live()) status.textContent=machineError(error)
      return
    }
    main.append(el('p',tr(
      'Use machine issue or machine rotate in the CLI on a trusted computer. This page only shows status and history and can revoke grants. It never starts a program.',
      '请在可信机器上使用命令行 machine issue 签发或 machine rotate 换发凭据。网页仅支持查询和撤销，不能启动程序。',
      '信頼できる端末のCLIで machine issue により発行し、machine rotate で更新します。この画面では状態と履歴の確認、許可の取り消しのみ行えます。プログラムは起動しません。'
    ),{className:'machineGuide'}))
    main.append(el('h3',tr('Recent grants (up to 200)','最近授权（最多 200 条）','最近の許可（最大200件）')))
    if (!rows.length) main.append(el('p',tr('No scheduled tasks','暂无定时任务','定期タスクはありません')))
    const people=new Map(snapshot.members.map(person=>[person.id,person]))
    for(const grant of rows) {
      const card=machineCard(grant,people)
      card.append(machineButton(machineHistory(),live,()=>showRuns(team,snapshot.orgId,grant,people)))
      if (grant.state!=='revoked') card.append(machineButton(revokeMachine(),live,()=>{
        if (!pending.has(v)) reviewMachine(team,grant,people)
      },'danger'))
      main.append(card)
    }
  }

  async function home() {
    const {v,main,live}=view(teamTitle())
    const team=await v.team()
    const snapshot=await team.overview({history:false})
    if (!live()) return
    const {members,resources,eventCount}=snapshot
    main.append(el('p',tr(
      'Preview for test data. Access links can be forwarded. Anyone with a member link can read that member’s assigned values.',
      '仅限测试数据。拿到成员链接的人都能读取分配给该成员的值，包括收到转发链接的人。',
      'テストデータ専用です。転送されたリンクを含め、リンクを持つ人は対象の値を閲覧できます。'
    )))
    const toolbar=el('div',null,{className:'teamActions'})
    toolbar.append(button(add(),()=>invite(team,members)),button(addSecret(),()=>edit(team,snapshot), 'primary'))
    toolbar.append(button(newGroup(),()=>readerGroup(team,snapshot)))
    toolbar.append(button(logTitle(),()=>activity(team)))
    toolbar.append(button(manageTasks(),event=>{
      if (event.isTrusted && live()) return taskManager(team)
    }))
    toolbar.append(machineButton(machinesTitle(),live,()=>machineManager(team)))
    main.append(toolbar, el('h3',tr('Variables','环境变量','環境変数')+' · '+resources.length))
    for (const r of resources) {
      const card=el('div',null,{className:'teamResource'})
      const readers=members.filter(m=>r.memberIds.includes(m.id)&&eligible(m,members))
      card.append(el('strong',resourceName(r)),el('small', readers.map(memberName).join(', ') ||
        tr('Owner only','仅所有者','所有者のみ')),button(t('edit'),()=>edit(team,snapshot,r)))
      main.append(card)
    }
    if (snapshot.groups.length) main.append(el('h3',tr('Reader groups','读者组','閲覧グループ')))
    for (const group of snapshot.groups) {
      const card=el('div',null,{className:'teamResource'})
      const people=members.filter(m=>group.memberIds.includes(m.id) && eligible(m,members))
      card.append(el('strong',group.label+' · '+group.id.slice(0,8)),
        el('small',tr('Readers','读者','閲覧者')+' '+people.length+' · '+tr('Variables','变量','変数')+' '+group.resourceIds.length),
        button(tr('Edit group','编辑组','グループを編集'),()=>readerGroup(team,snapshot,group)))
      main.append(card)
    }
    main.append(el('h3',tr('People','团队成员','メンバー')+' · '+members.length))
    for(const m of members) {
      const card=el('div',null,{className:'teamResource'})
      const status=eligible(m,members) ? (m.kind==='employee'?staff():guest()) : tr('Inactive','已停用或过期','無効')
      card.append(el('strong',memberName(m)),el('small',status+(m.expiresAt?' · '+new Date(m.expiresAt).toLocaleString(locale):'')),
        button(tr('Review access','检查权限','権限を確認'),()=>review(v,team,m)))
      main.append(card)
    }
    main.append(el('small',tr('Encrypted deliveries','已交付密文','暗号化データの配信')+' · '+eventCount))
  }

  function invite(team,members) {
    const {main,live}=view(add())
    const form=el('form')
    const label=field(form,tr('Display name','显示名称','表示名'),'text',{maxLength:100})
    const role=select(form,tr('Type','类型','種類'),[['employee',staff()],['guest',guest()]])
    const sponsor=select(form,tr('Sponsor','担保人','保証人'),[['','—'],...members
      .filter(m=>m.kind==='employee'&&eligible(m,members)).map(m=>[m.id,memberName(m)])])
    const days=field(form,tr('Access in days','有效天数','有効日数'),'number',{min:1,max:3650,value:'7'})
    role.onchange=()=>{
      const isGuest=role.value==='guest'
      for(const input of [sponsor,days]) {
        input.parentElement.hidden=!isGuest
        input.disabled=!isGuest
        input.required=isGuest
      }
    }
    role.onchange()
    submit(form,add(),async()=>{
      if (!live()) return
      const isGuest=role.value==='guest'
      const display=label.value.trim()
      const {id,link}=await team.invite({label:display,kind:role.value,
        sponsorId:isGuest?sponsor.value:null, expiresAt:isGuest?Date.now()+days.valueAsNumber*86400000:null})
      if (!live()) return
      const input=el('input',null,{type:'password',readOnly:true,value:link,autocomplete:'off'})
      input.setAttribute('aria-label',tr('Private member link','成员专属链接','専用リンク'))
      main.replaceChildren(el('strong',display+' · '+id.slice(0,8)), el('p',tr(
        'Copy this link now and send it privately. You cannot retrieve it again. If lost, revoke it and invite again.',
        '现在复制链接并私下交给成员。关闭后无法再查看。丢失后请先撤销，再重新邀请。',
        'リンクをコピーして本人にだけ送ってください。再表示できません。紛失時は無効にして再招待してください。'
      )), input, button(tr('Copy member link','复制成员链接','リンクをコピー'),async()=>{
        if (!live()) return
        await navigator.clipboard.writeText(link)
        if(live()) say(t('copied'))
      },'primary'),button(cancel(),home))
    })
    main.append(form,button(cancel(),home))
  }

  async function edit(team,snapshot,previous=null) {
    const {v,main,live}=view(previous?resourceName(previous):addSecret())
    const existing=previous ? await team.read(previous) : []
    if (!live()) return
    const form=el('form')
    const scope={required:true,pattern:'[A-Za-z0-9][A-Za-z0-9._\\-]{0,127}',maxLength:128}
    const group=field(form,tr('Project ID','项目编号','プロジェクト ID'),'text',{...scope,value:previous?.vaultId||''})
    const environment=field(form,tr('Environment','环境','環境'),'text',{...scope,value:previous?.environment||''})
    group.readOnly=environment.readOnly=!!previous
    form.append(el('small',tr('Project and environment are visible to the server. Use short ASCII names.',
      '项目编号和环境对服务端可见，请使用简短英文标识。','プロジェクト ID と環境はサーバーに表示されます。英数字で入力してください。')))
    const entries=[]
    for (const [key,value] of existing.length?existing:[['','']]) {
      const name=field(form,tr('Variable name','变量名','変数名'),'text',{value:key,maxLength:512,spellcheck:false})
      const secret=field(form,tr('Value','变量值','値'),'password',{value,spellcheck:false})
      if (secret.value!==value || name.value!==key) throw Error('不支持的条目')
      entries.push([name,secret])
    }
    const attached=snapshot.groups.filter(g=>g.resourceIds.includes(previous?.id))
    const inherited=new Set(attached.flatMap(g=>g.memberIds))
    if (attached.length) {
      form.append(el('p',tr('Also granted by group','另由组授权','グループの許可')+' · '+attached.map(g=>g.label).join(', ')))
    }
    form.append(el('strong',attached.length?tr('Direct access','直接授权','直接の許可'):grantTitle()))
    const checks = []
    for(const m of snapshot.members.filter(m=>eligible(m,snapshot.members))) {
      const label=el('label',null,{className:'shareChoice'})
      const input=el('input',null,{type:'checkbox',checked:(previous?.directIds ?? previous?.memberIds ?? []).includes(m.id)})
      const suffix=inherited.has(m.id)?tr(' (also via group)','（组内可读）','（グループ経由）'):''
      label.append(input,el('span',memberName(m)+suffix))
      form.append(label)
      checks.push([input,m.id])
    }
    if (attached.length) form.append(el('p',tr(
      'Removing direct access does not remove group access. Detach groups before deleting a variable.',
      '取消直接授权不会移除组权限。删除变量前要先解除组关联。',
      '直接の許可を外してもグループで閲覧できます。変数を削除する前にグループから外してください。')))
    else form.append(el('p',tr(
      'Leave unchecked for owner only. Change the value at its source after removing someone who had access.',
      '不勾选则仅自己可读。移除有权访问的成员后，请在来源系统更换原值。',
      '選択しなければ所有者専用です。権限を取り消した後は発行元でも値を変更してください。'
    )))
    submit(form,t('save'),async()=>{
      if (!live()) return
      await team.put({vaultId:group.value,environment:environment.value,previous,
        fields:entries.map(([k,s])=>[k.value,s.value]),memberIds:checks.filter(([box])=>box.checked).map(([,id])=>id)})
      if (live()) await home()
    })
    main.append(form,button(cancel(),home))
    if (previous) main.append(button(emergencyTitle(),()=>{ if (live()) return emergency(team,snapshot,previous) },'danger'))
    if (previous && !attached.length) main.append(button(t('removeVariable'),()=>{
      if (!live()) return
      clear()
      ask(t('removeVariable'),resourceName(previous),async()=>{
        if (v!==getVault()) return
        await team.remove(previous)
        if (v===getVault()) await home()
      })
    },'danger'))
  }

  const emergencyTitle=()=>tr('Emergency stop','泄露应急','緊急停止')
  const leakSteps=()=>tr(
    'Issue a new value at the source, switch its users, disable the old value and check the source access log. Save the new value here before granting access again.',
    '请在来源系统签发新值，切换使用方，停用旧值，并核对来源系统的访问日志。先在这里保存新值，再重新授权。',
    '発行元で新しい値を発行し、利用側を切り替え、古い値を無効にして、アクセスログを確認してください。新しい値をここに保存してから、改めて許可してください。')
  async function exposurePanel(team,id,members) {
    const box=el('section',null,{className:'exposure'})
    box.append(el('h3',tr('May already hold a value','可能已经拿到过值的对象','値を取得済みの可能性がある相手')))
    let report
    try { report=await team.exposure(id) } catch {
      box.append(el('p',tr('History unavailable. Review each member separately.','无法取得交付情况，请逐个成员核对。',
        '配信状況を取得できません。メンバーごとに確認してください。')))
      return box
    }
    if (!report.complete) box.append(el('p',tr('Earlier history is incomplete.','早期记录不完整。','以前の記録は不完全です。')))
    if (!report.rows.length) box.append(el('p',tr('No recorded release','未查到交付或启动记录','配信や起動の記録はありません')))
    for (const row of report.rows) {
      const m=members.find(x=>x.id===row.memberId)
      const card=el('div',null,{className:'shelfRow'})
      card.append(el('strong',m?memberName(m):row.memberId))
      const last=[row.lastDeliveryAt,row.lastMachineAt,row.lastTaskAt].filter(at=>at!==null)
      const line=(label,value)=>card.append(el('small',label+' · '+value))
      if (!last.length) card.append(el('small',tr('Had access, no recorded delivery','有过权限，未查到交付','権限あり、配信記録なし')))
      else {
        if (row.deliveries) line(tr('Deliveries','交付次数','配信回数'),row.deliveries)
        if (row.machineStarts) line(tr('Scheduled starts','定时启动','定期起動'),row.machineStarts)
        if (row.taskStarts) line(tr('Task starts','任务启动','タスク起動'),row.taskStarts)
        if (row.unfinished) line(tr('No result yet. Check the machine that ran it','未见结果，请到执行的机器上核对','結果未着。実行したマシンで確認'),row.unfinished)
        line(tr('Latest','最近一次','直近'),new Date(Math.max(...last)).toLocaleString(locale))
      }
      box.append(card)
    }
    box.append(el('p',tr('Covers all versions released by this server. It does not prove decryption, and copies made elsewhere are not recorded.',
      '统计本服务交付过的所有版本，不能证明有人解密，别处的副本没有记录。',
      'このサーバーが渡した全バージョンの集計です。復号の証明ではなく、外部のコピーは記録されません。')))
    return box
  }
  async function emergency(team,snapshot,resource) {
    const {v,main,live}=view(emergencyTitle()+' · '+resourceName(resource))
    const attached=snapshot.groups.filter(g=>g.resourceIds.includes(resource.id))
    const readers=snapshot.members.filter(m=>resource.memberIds.includes(m.id) && eligible(m,snapshot.members))
    main.append(el('p',tr('Removes every reader and group link, revokes scheduled grants and cancels pending tasks for this variable set. Others are not changed.',
      '移除这组变量的全部读者和读者组关联，撤销定时授权，取消未接手的任务。其他变量不受影响。',
      'この変数の閲覧者とグループの関連付けをすべて外し、定期許可を無効化し、未着手のタスクを取り消します。他の変数は変わりません。')))
    main.append(el('p',tr('Can read now','当前可读','現在の閲覧者')+' · '+(readers.map(memberName).join(', ') || tr('Owner only','仅所有者','所有者のみ'))))
    if (attached.length) main.append(el('p',tr('Groups','读者组','グループ')+' · '+attached.map(g=>g.label).join(', ')))
    // The stop button never waits for the history report.
    main.append(button(tr('Stop all access','立即停止全部访问','すべてのアクセスを停止'),()=>{
      if (!live()) return
      clear()
      ask(emergencyTitle(),resourceName(resource)+'\n'+tr('The leaked value still works at the source until you replace it there.',
        '泄露的值在来源系统换掉之前仍然有效。','発行元で変更するまで、漏えいした値は有効です。'),async()=>{
        if (v!==getVault()) return
        await team.stop(resource)
        if (v!==getVault()) return
        const result=view(emergencyTitle()+' · '+resourceName(resource))
        result.main.append(el('p',tr('Access stopped','已停止全部访问','アクセスを停止しました'),{role:'status'}),el('p',leakSteps()))
        const panel=await exposurePanel(team,resource.id,snapshot.members)
        if (result.live()) result.main.append(panel,button(cancel(),home))
      })
    },'danger'),button(cancel(),home))
    const panel=await exposurePanel(team,resource.id,snapshot.members)
    if (live()) main.append(panel)
  }

  async function review(v,team,selected) {
    const {main,live}=view(memberName(selected))
    const {members,resources,events,changes}=await team.overview()
    if (!live()) return
    const m=members.find(x=>x.id===selected.id)
    if (!m) return home()
    const guests=members.filter(x=>x.sponsorId===m.id)
    const subjects=[m,...guests]
    const affected=new Map(subjects.map(x=>[x.id,x]))
    let usage
    try { usage=await team.taskReview(selected.id,subjects) } catch { /* An old server has no task log. */ }
    if (!live()) return
    const activity=el('section',null,{className:'taskReviewHistory'})
    activity.append(el('h3',manageTasks()))
    if (!usage) activity.append(el('p',tr('Task history unavailable. Check separately.',
      '任务记录不可用，请另行核对。','タスク履歴を取得できません。別途確認してください。')))
    else {
      activity.append(el('p',tr(
        'Task requests do not prove that members read values. Check uncertain results with the target service.',
        '申请任务不能证明成员读取过变量值。结果未知时，请到目标服务核对。',
        'タスクの申請は値の閲覧を意味しません。結果不明の場合は実行先で確認してください。')))
      for (const row of usage) {
        const box=el('div',null,{className:'shelfRow'})
        box.append(el('strong',memberName(affected.get(row.memberId))))
        const line=(label,value)=>box.append(el('small',label+' · '+value))
        line(tr('Grants','任务授权','許可'),row.granted)
        line(tr('Requests','任务申请','申請'),row.requested)
        line(tr('Starts authorized','允许启动','起動許可'),row.dispatched)
        line(tr('Outcome unknown','结果未知','結果不明'),row.uncertain)
        if (row.lastDispatchAt!==null)
          line(tr('Latest start authorization','最近允许启动时间','直近の起動許可'),new Date(row.lastDispatchAt).toLocaleString(locale))
        for(const job of row.unresolved) {
          const info=el('details')
          info.append(el('summary',job.action+' · '+job.vaultId+' / '+job.environment))
          info.append(el('small',job.id),el('small',job.resourceId+' · '+job.version))
          info.append(el('small',new Date(job.claimedAt).toLocaleString(locale)))
          info.append(el('small',job.dispatchAt===null
            ? tr('No start record. Check the executor.','没有启动许可记录，请核对执行器。','起動許可の記録なし。実行環境を確認してください。')
            : tr('Start authorized','允许启动','起動許可')+' · '+new Date(job.dispatchAt).toLocaleString(locale)))
          box.append(info)
        }
        for(const task of row.active)
          line(taskState()[task.state],task.action+' · '+task.id)
        activity.append(box)
      }
      if (usage.some(row=>row.active.length))
        activity.append(button(manageTasks(),event=>{ if (event.isTrusted && live()) return taskManager(team) }))
    }
    let scheduled
    try { scheduled=await team.machineReview(selected.id,subjects) } catch { /* Older server */ }
    if (!live()) return
    activity.append(el('h3',machinesTitle()))
    if (!scheduled) activity.append(el('p',tr('Scheduled history unavailable. Check separately.',
      '定时授权记录不可用，请另行核对。','定期許可の履歴を取得できません。別途確認してください。')))
    else {
      activity.append(el('p',tr('Claims / possible machine deliveries / unknown. Review rotation after delivery. Human access is unproven.',
        '领取 / 机器可能取值 / 结果未知。交付后请核对换密，不代表成员本人看过。',
        '受付 / マシンへの配信可能性 / 結果不明。配信後は更新を検討。本人の閲覧は未確認です。')))
      for (const job of scheduled) {
        const box=el('div',null,{className:'shelfRow'})
        box.append(el('strong',[memberName(affected.get(job.memberId)),job.vaultId,job.environment,machineStates()[job.state]].join(' · ')),
          el('small',[job.resourceId,job.version,job.id].join(' · ')),el('small',[job.used,job.released,job.uncertain].join(' / ')))
        activity.append(box)
      }
    }
    main.append(activity)
    const actual=events.filter(e=>affected.has(e.memberId)).sort((a,b)=>a.at-b.at)
    const assigned=resources.filter(r=>r.memberIds.some(id=>affected.has(id)))
    const changesByResource=new Map()
    for (const entry of changes || []) {
      if (!entry.resourceId) continue
      for (const action of ['granted','removed']) for (const id of entry[action]) {
        if (!affected.has(id)) continue
        const history=changesByResource.get(entry.resourceId) || []
        history.push({action:entry.kind==='baseline'?'observed':action,at:entry.at,memberId:id})
        changesByResource.set(entry.resourceId,history)
      }
    }
    const listed=new Set([...actual.map(e=>e.resourceId),...assigned.map(r=>r.id),...changesByResource.keys()])
    if (!changes || changes.some(c=>c.kind==='baseline')) main.append(el('p',tr(
      'Earlier permission history is unavailable. Check older assignments separately.',
      '早期授权记录不完整，请另行核对迁移前的权限。',
      '移行前の権限履歴は不完全です。以前の割り当てを別途確認してください。'
    )))
    main.append(el('p',tr(
      'Delivery means the server released ciphertext to the link. It does not prove who decrypted it. Check these secrets for rotation.',
      '交付记录表示服务端向该链接返回过密文，无法证明具体是谁解密了它。请核对下列变量是否需要轮换。',
      '配信記録はリンクへの暗号化データ配信を示します。復号した人は特定できません。値の更新を検討してください。'
    )))
    for(const id of listed){
      const r=resources.find(x=>x.id===id)
      const times=actual.filter(e=>e.resourceId===id)
      const row=el('div',null,{className:'shelfRow'})
      row.append(el('strong',r?resourceName(r):id),
        el('small',tr('Deliveries','交付次数','配信回数')+' · '+times.length))
      if (r) for (const reader of subjects) {
        if (r.memberIds.includes(reader.id) && eligible(reader,members))
          row.append(el('small',tr('Can read','当前可读','閲覧可')+' · '+memberName(reader)))
      }
      const log=changesByResource.get(id) || []
      if (log.length) {
        const actions={
          granted:tr('Granted','授予读取','閲覧を許可'),
          removed:tr('Removed','移除授权','権限を削除'),
          observed:tr('Assigned at migration','迁移时已授权','移行時に割り当て済み'),
        }
        const details=el('details')
        details.append(el('summary',tr('Assignment history','授权记录','権限履歴')+' · '+log.length))
        for (const change of log.slice().reverse()) details.append(el('small',
          memberName(affected.get(change.memberId))+' · '+actions[change.action]+' · '+new Date(change.at).toLocaleString(locale)))
        row.append(details)
      }
      if (!times.length) row.append(el('small',tr('No delivery recorded. Verify prior access.',
        '无交付记录，仍需核实曾经的权限。','配信記録はありません。過去の権限を確認してください。')))
      for(const e of times.slice(-10).reverse())
        row.append(el('small',memberName(affected.get(e.memberId))+' · '+new Date(e.at).toLocaleString(locale)+' · '+e.version.slice(0,8)))
      main.append(row)
    }
    if (guests.length) main.append(el('p',tr('Sponsored guests','担保访客','保証対象')+' · '+guests.map(memberName).join(', ')))
    if (m.active) main.append(button(t('revokeMember'),()=>{
      if (!live()) return
      clear()
      ask(t('revokeMember'),tr('Blocks this link and its sponsored guests. Copies cannot be recalled.',
        '此链接及其担保的访客将失去访问权。已取得的内容无法收回。','このリンクと保証対象のゲストを無効化します。取得済みの内容は回収できません。'),async()=>{
        if (v!==getVault()) return
        await team.revoke(m.id)
        if (v===getVault()) await home()
      })
    },'danger'))
    main.append(button(cancel(),home))
  }
  return home
}
