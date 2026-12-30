import { locale, t } from './i18n.js'

const tr = (en,zh,ja) => locale === 'ja' ? ja : locale === 'zh-CN' ? zh : en
export const teamTitle = () => tr('Team access','团队访问','チームアクセス')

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

  async function review(v,team,selected) {
    const {main,live}=view(memberName(selected))
    const {members,resources,events,changes}=await team.overview()
    if (!live()) return
    const m=members.find(x=>x.id===selected.id)
    if (!m) return home()
    const guests=members.filter(x=>x.sponsorId===m.id)
    const subjects=[m,...guests]
    const affected=new Map(subjects.map(x=>[x.id,x]))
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
