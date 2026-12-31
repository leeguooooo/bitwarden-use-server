// Shared by the CLI and web vault. Keep event labels local and never render
// arbitrary messages, URLs, device names or other data from a server.
const messages={
  title:['登录与安全记录','Sign-in and security history','ログインとセキュリティ履歴'],
  signed_in:['登录成功','Signed in','ログイン成功'],
  renewed:['会话续期','Session renewed','セッション更新'],
  removed:['会话已移除','Session removed','セッション削除'],
  credentials:['账户凭据已更改','Account credentials changed','アカウント認証情報の変更'],
  reset:['全部会话已重置','All sessions reset','全セッションのリセット'],
  mfa_on:['已启用两步验证','Two-step login enabled','2段階認証を有効化'],
  mfa_off:['已关闭两步验证','Two-step login disabled','2段階認証を無効化'],
  note:['仅含启用记录后的成功操作，最多显示 500 条。续期可能由客户端自动完成。退出、撤销或清理过期登录都会移除会话。',
    'Up to 500 successful events since recording began. Clients can renew automatically. Sign-out, revocation and expiry cleanup all remove sessions.',
    '記録開始後の成功した操作を最大500件表示します。自動更新を含みます。ログアウト、取り消し、期限切れの整理はいずれもセッション削除として記録されます。'],
  gap:['更早的记录已超出保留范围，不能据此判断当时无人登录。','Earlier records have expired. Sign-ins may be missing.','保持期間外の古いログイン記録が欠けています。'],
  none:['此范围内没有可用记录。','No retained events in this range.','この範囲に保存されている記録はありません。'],
  failed:['无法核对登录记录，请检查服务版本并重新加载。','Cannot verify history. Check the server version and reload.','履歴を確認できません。サーバーのバージョンを確認して再読み込みしてください。'],
  more:['显示更早的记录','Show older events','以前の記録を表示'],
  all:['全部记录','All retained events','保存中の全履歴'],
  day:['过去 24 小时','Last 24 hours','過去24時間'],
  week:['过去 7 天','Last 7 days','過去7日間'],
  range:['时间范围','Time range','期間'],
}
export function activityLabels(locale) {
  const i=locale.startsWith('zh')?0:locale.startsWith('ja')?2:1
  return Object.fromEntries(Object.entries(messages).map(([key,values])=>[key,values[i]]))
}
const safe=n=>Number.isSafeInteger(n) && n>=0
const exact=(row,keys)=>row && typeof row==='object' && !Array.isArray(row) &&
  keys.length===Object.keys(row).length && keys.every(key=>Object.hasOwn(row,key))
const check=ok=>{if(!ok) throw Error('服务异常')}
const sessionKinds=['signed_in','renewed','removed']
const accountKinds=['credentials','reset','mfa_on','mfa_off']
const end=253402300800000
export async function readActivity(request,active,{after=0,from=0,until=end}={}) {
  check(safe(after) && safe(from) && safe(until) && from<until && until<=end)
  const data=[]
  let through, droppedThrough, before, currentId
  do {
    check(active())
    const floor=Math.max(after,droppedThrough??0)
    const params=new URLSearchParams({after:String(floor),from:String(from),until:String(until)})
    if (before) {
      params.set('before',String(before))
      params.set('through',String(through))
    }
    const page=await request('/v1/session-events?'+params)
    check(active() && exact(page,['through','droppedThrough','data','before']) &&
      safe(page.through) && page.through>=after && safe(page.droppedThrough) &&
      page.droppedThrough<=page.through && Array.isArray(page.data) && page.data.length<=40)
    // Older events may roll out while fetching pages. Only a gap inside
    // the requested range, a rollback or a changed upper bound is unsafe.
    if (through!==undefined) check(page.through===through && page.droppedThrough>=droppedThrough &&
      page.droppedThrough<=floor && page.data.length)
    through=page.through
    droppedThrough=page.droppedThrough
    for(const row of page.data) {
      check(exact(row,['seq','at','kind','sessionId','current']) &&
        safe(row.seq) && row.seq>after && row.seq>droppedThrough && row.seq<=through &&
        (!data.length || row.seq<data.at(-1).seq) && safe(row.at) && row.at>=from && row.at<until &&
        typeof row.current==='boolean')
      if (sessionKinds.includes(row.kind)) {
        check(typeof row.sessionId==='string' && /^[a-f0-9]{32}$/.test(row.sessionId))
        if (row.current) {
          check(row.kind!=='removed' && (!currentId || currentId===row.sessionId))
          currentId=row.sessionId
        }
      } else check(accountKinds.includes(row.kind) && row.sessionId===null && !row.current)
      data.push(row)
    }
    check(data.length<=500 && (page.before===null ||
      (page.data.length===40 && page.before===data.at(-1).seq)))
    before=page.before
  } while(before)
  return {through,droppedThrough,gap:droppedThrough>after,data}
}
