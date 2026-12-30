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
    main.append(toolbar, el('h3',tr('Variables','环境变量','環境変数')+' · '+resources.length))
    for (const r of resources) {
      const card=el('div',null,{className:'teamResource'})
      const readers=members.filter(m=>r.memberIds.includes(m.id)&&eligible(m,members))
      card.append(el('strong',resourceName(r)),el('small', readers.map(memberName).join(', ') ||
        tr('Owner only','仅所有者','所有者のみ')),button(t('edit'),()=>edit(team,snapshot,r)))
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
    form.append(el('strong',grantTitle()))
    const checks = []
    for(const m of snapshot.members.filter(m=>eligible(m,snapshot.members))) {
      const label=el('label',null,{className:'shareChoice'})
      const input=el('input',null,{type:'checkbox',checked:previous?.memberIds.includes(m.id) || false})
      label.append(input,el('span',memberName(m)))
      form.append(label)
      checks.push([input,m.id])
    }
    form.append(el('p',tr(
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
    if (previous) main.append(button(t('removeVariable'),()=>{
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
    const {members,resources,events}=await team.overview()
    if (!live()) return
    const m=members.find(x=>x.id===selected.id)
    if (!m) return home()
    const guests=members.filter(x=>x.sponsorId===m.id)
    const subjects=[m,...guests]
    const affected=new Map(subjects.map(x=>[x.id,x]))
    const actual=events.filter(e=>affected.has(e.memberId)).sort((a,b)=>a.at-b.at)
    const assigned=resources.filter(r=>r.memberIds.some(id=>affected.has(id)))
    const listed=new Set([...actual.map(e=>e.resourceId),...assigned.map(r=>r.id)])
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
