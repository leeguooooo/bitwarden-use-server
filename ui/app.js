import {Vault} from './client.js'
import {password,search,matches,preview,migrate} from './tools.js'
const $=id=>document.getElementById(id)
const extension=location.protocol==='chrome-extension:'
if(extension)document.documentElement.classList.add('popup')
const web=['https:','http:'].includes(location.protocol)&&location.hostname!=='tauri.localhost'
$('server').value=localStorage.getItem('endpoint')||(web?location.origin:'')
$('email').value=localStorage.getItem('email')||''
let vault,items=[],current,page,timer,toast,creating=false,editing
function say(text){
  const el=$('message')
  const parent=document.querySelector('dialog[open]')||document.body
  parent.append(el)
  el.textContent=text
  el.hidden=false
  clearTimeout(toast)
  toast=setTimeout(()=>el.hidden=true,4000)
}
function guard(fn){
  return async event=>{
    event?.preventDefault()
    const button=event?.submitter||event?.currentTarget
    if(button)button.disabled=true
    try{await fn(event)}catch(e){say(e.message)}
    finally{if(button)button.disabled=false}
  }
}
function el(tag,text,cls){
  const n=document.createElement(tag)
  if(text!=null)n.textContent=text
  if(cls)n.className=cls
  return n
}
function button(label,fn,cls){
  const b=el('button',label,cls)
  b.onclick=guard(fn)
  return b
}
function ask(title,detail,action){
  $('prompt').textContent=title
  $('explain').textContent=detail
  const v=vault
  $('yes').onclick=guard(async()=>{
    if(v!==vault)return
    $('confirm').close()
    await action()
  })
  $('confirm').onclose=()=>{$('yes').onclick=null}
  $('confirm').showModal()
}
$('no').onclick=()=>$('confirm').close()
function resetTimer(){clearTimeout(timer);if(vault)timer=setTimeout(lock,120000)}
function lock(){
  vault?.lock()
  vault=current=editing=page=null
  items=[]
  for(const id of ['rows','detail','prompt','explain'])$(id).replaceChildren()
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close()
  $('edit').reset()
  $('query').value=$('file').value=$('pass').value=$('repeat').value=$('code').value=''
  $('vault').hidden=$('lock').hidden=true
  $('auth').hidden=false
  $('message').hidden=true
  $('submit').disabled=false
}
for(const event of ['pointerdown','keydown'])document.addEventListener(event,resetTimer)
window.addEventListener('pagehide',lock)
document.addEventListener('visibilitychange',()=>{if(document.hidden && vault)lock()})
$('lock').onclick=lock
$('mode').onclick=()=>{
  creating=!creating
  $('setupFields').hidden=!creating
  $('mode').textContent=creating?'已有密码库':'创建新密码库'
  $('submit').textContent=creating?'创建并解锁':'解锁'
  $('title').textContent=creating?'初始化私人密码库':'解锁密码库'
}
$('auth').onsubmit=guard(async()=>{
  const v=new Vault($('server').value.trim()),email=$('email').value.trim(),pass=$('pass').value
  if(creating&&(! $('code').value||pass!==$('repeat').value))throw Error('检查初始化码和两次输入的主密码')
  vault=v
  resetTimer()
  if(creating){
    await v.setup(email,pass,$('code').value.trim())
    if(v!==vault)return
    $('mode').click()
  }
  $('pass').value=$('repeat').value=$('code').value=''
  if(v!==vault)return
  await v.unlock(email,pass)
  if(v!==vault)return
  localStorage.setItem('endpoint',v.origin)
  localStorage.setItem('email',email)
  $('auth').hidden=true
  $('lock').hidden=$('vault').hidden=false
  $('query').focus()
  await refresh()
})
async function refresh(){
  const v=vault
  const data=await v.list()
  if(v!==vault)return
  items=data
  if(extension){
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
    if(v!==vault)return
    page=tab?.url
  }
  render()
}
$('refresh').onclick=guard(refresh)
$('query').oninput=()=>render()
function render(){
  const results=search(items,$('query').value,page)
  $('count').textContent=results.length+' 条记录'
  const rows=$('rows')
  rows.replaceChildren()
  if(!results.length)rows.append(el('p',items.length?'没有匹配项':'从新建或导入开始'))
  for(const item of results){
    const row=button('',()=>show(item),'row')
    const label=el('span',item.name)
    label.append(el('small',item.login?.username||'私人条目'))
    row.append(el('i',item.name[0].toUpperCase()),label)
    if(matches(item,page))row.append(el('small','本站'))
    row.dataset.id=item.id
    rows.append(row)
  }
  show(results[0],false)
}
async function fill(item){
  const v=vault
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
  if(v!==vault||!matches(item,tab.url)||tab.url!==page)throw Error('当前页面已变更')
  const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},args:[page,item.login.username,item.login.password],
    func:(expected,user,secret)=>{
      if(location.href!==expected||self!==top)return false
      const visible=i=>!i.disabled&&!i.readOnly&&i.getClientRects().length&&getComputedStyle(i).visibility==='visible'
      const fields=[...document.querySelectorAll('input[type=password]')].filter(i=>visible(i)&&i.autocomplete!=='new-password')
      if(fields.length!==1)return false
      const pwd=fields[0],form=pwd.form
      if(form&&new URL(form.action).origin!==location.origin)return false
      const inputs=[...(form||document).querySelectorAll('input')].filter(i=>visible(i)&&['text','email'].includes(i.type))
      const login=inputs.find(i=>i.autocomplete==='username')||(inputs.length===1?inputs[0]:null)
      const set=(i,value)=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,value)
        for(const type of ['input','change'])i.dispatchEvent(new Event(type,{bubbles:true}))
      }
      if(login&&user)set(login,user)
      if(location.href!==expected||!pwd.isConnected)return false
      set(pwd,secret)
      return true
    }})
  if(result)window.close()
  else throw Error('未找到唯一的登录表单')
}
function show(item,selected=true){
  const box=$('detail')
  box.replaceChildren()
  current=item
  box.parentElement.classList.toggle('selected',selected&&!!item)
  if(!item)return
  for(const row of $('rows').children)row.classList.toggle('active',row.dataset.id===item.id)
  box.append(button('‹ 返回',()=>show(item,false),'back'),el('h2',item.name))
  if(matches(item,page)&&item.login?.password)box.append(button('填入 '+new URL(page).hostname,()=>fill(item),'primary'))
  function field(label,value,hidden=false){
    if(!value)return
    const block=el('div',null,'field'),val=el('div',hidden?'••••••••••':value)
    block.append(el('small',label),val,button('复制',async()=>{await navigator.clipboard.writeText(value);say('已复制到系统剪贴板')}))
    if(hidden)block.append(button('显示 / 隐藏',()=>val.textContent=val.textContent===value?'••••••••••':value))
    box.append(block)
  }
  field('账号',item.login?.username)
  field('密码',item.login?.password,true)
  for(const u of item.login?.uris||[])field('网址',u.uri)
  field('备注',item.notes,true)
  if(item.type!==1)box.append(el('p','完整字段请在 Bitwarden 客户端查看'))
  const actions=el('div',null,'bar')
  if(item.type===1)actions.append(button('编辑',()=>edit(item)))
  actions.append(button('删除',()=>ask('永久删除该条目？','无法撤销。',async()=>{await vault.remove(item);await refresh()})))
  box.append(actions)
}
function edit(item){
  editing=item
  $('name').value=item?.name||''
  $('uri').value=item?.login?.uris?.[0]?.uri||''
  $('user').value=item?.login?.username||''
  $('secret').value=item?.login?.password||''
  $('notes').value=item?.notes||''
  $('editor').showModal()
}
$('add').onclick=()=>edit(null)
$('gen').onclick=()=>{$('secret').value=password();$('secret').type='text'}
$('cancel').onclick=()=>$('editor').close()
$('editor').onclose=()=>{$('secret').type='password';$('edit').reset();editing=null}
$('edit').onsubmit=guard(async()=>{
  const item=structuredClone(editing||{type:1,login:{}})
  item.name=$('name').value
  item.notes=$('notes').value||null
  item.login.username=$('user').value
  item.login.password=$('secret').value
  const uri=$('uri').value
  if(uri!==(item.login.uris?.[0]?.uri||''))item.login.uris=[...(uri?[{uri,match:3}]:[]),...(item.login.uris||[]).slice(1)]
  await vault.save(item)
  $('editor').close()
  await refresh()
})
$('import').onclick=()=>$('file').click()
$('file').onchange=guard(async()=>{
  const v=vault,file=$('file').files[0]
  $('file').value=''
  if(!file)return
  if(file.size>20000000)throw Error('文件超过 20 MB')
  const raw=await file.text()
  if(v!==vault)return
  let json
  try{json=JSON.parse(raw)}catch{throw Error('JSON 格式无效')}
  const plan=preview(json,items)
  ask('导入 '+plan.items.length+' 条？','跳过 '+plan.duplicates+' 条疑似重复，'+plan.unsupported+' 条暂不支持。原文件不会上传。',async()=>{
    try{say('已导入 '+await migrate(v,plan)+' 条')}finally{if(v===vault)await refresh()}
  })
})
document.addEventListener('keydown',e=>{
  if($('vault').hidden||document.querySelector('dialog[open]'))return
  if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();$('query').select()}
  if(e.key==='Escape')lock()
  if(e.key==='Enter'&&e.target===$('query')&&current)show(current)
})
