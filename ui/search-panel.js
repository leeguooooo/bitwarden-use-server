import { t } from './i18n.js'
import { searchControls, siteHost, tagTree } from './tools.js'

// Only the current query survives closing this panel. Do not persist queries,
// item names, tags or counts to browser storage, URLs or native preferences.
export function installSearchPanel({active,items,count,apply}) {
  const get=id=>document.getElementById(id)
  const dialog=get('searchPanel'), form=get('searchForm'), query=get('query')
  const fields=['title','user','file','site','after','before']
  const flags=['favorite','withfile','withotp','untagged']
  const input=key=>form.elements.namedItem(key)
  const clear=()=>{
    form.reset()
    input('tag').replaceChildren()
    get('searchTotal').textContent=''
    get('searchError').textContent=''
    get('applySearch').disabled=false
  }
  function build() {
    const parts=[]
    const add=(key,value)=>{
      if (value) parts.push(key+':'+(/\s/u.test(value)?'"'+value+'"':value))
    }
    for (const key of fields) add(key,input(key).value)
    for (const key of ['type','tag','sort']) add(key,input(key).value)
    for (const key of flags) {
      if (!input(key).checked) continue
      if (key.startsWith('with')) add('has',key.slice(4))
      else add('is',key)
    }
    if (input('rest').value.trim()) parts.push(input('rest').value.trim())
    return parts.join(' ')
  }
  function preview() {
    if (!active() || !dialog.open) return
    let problem=''
    if (fields.some(key=>input(key).value.includes('"'))) problem=t('filterQuote')
    else if (input('site').value && !siteHost(input('site').value)) problem=t('filterHostError')
    else if (input('after').value && input('before').value && input('after').value>=input('before').value)
      problem=t('filterRange')
    get('searchError').textContent=problem
    get('applySearch').disabled=!!problem
    const value=build()
    const matches=problem ? 0 : count(value)
    get('searchTotal').textContent=problem?'':t(matches===1?'oneItem':'count',{count:matches})
    if (!problem) return value
  }
  get('searchOptions').onclick=()=>{
    if (!active() || dialog.open) return
    clear()
    const {options,rest}=searchControls(query.value)
    const select=input('tag')
    select.append(new Option(t('filterEveryTag'),''))
    for (const {path,count} of tagTree(items())) select.append(new Option(path+' ('+count+')',path))
    if (options.tag && !Array.from(select.options).some(option=>option.value===options.tag))
      select.append(new Option(options.tag,options.tag))
    for (const key of [...fields,'tag','type','sort']) input(key).value=options[key] || ''
    for (const key of flags) input(key).checked=!!options[key]
    input('rest').value=rest
    dialog.showModal()
    form.querySelector('.searchFields').scrollTop=0
    preview()
  }
  get('closeSearch').onclick=()=>dialog.close()
  get('resetSearch').onclick=()=>{ form.reset(); preview() }
  form.oninput=preview
  form.onsubmit=event=>{
    event.preventDefault()
    const value=preview()
    if (value===undefined) return
    dialog.close()
    apply(value)
  }
  dialog.onclose=()=>{ if (!dialog.open) clear() }
  return clear
}
