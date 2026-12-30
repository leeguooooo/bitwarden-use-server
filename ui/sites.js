import { t } from './i18n.js'

// The extension never needs the path, query, fragment or tab title when
// the owner explicitly links a new login to a site.
export function currentSite(tab) {
  if (!Number.isInteger(tab?.id) || tab.id<0 || tab.pendingUrl || typeof tab.url!=='string') return null
  try {
    const url = new URL(tab.url)
    if (url.protocol!=='https:' || url.username || url.password || !url.hostname) return null
    return url.origin
  } catch { return null }
}

const modes = [[1,'siteOrigin'],[3,'siteExact'],[2,'sitePrefix'],[5,'siteNever']]

export function siteModeLabel(mode) {
  return t(modes.find(([id])=>id === mode)?.[1] ?? 'siteOriginal')
}

// Unsupported rules, including imported regular expressions, are never reinterpreted.
export function siteRule(previous, value, mode) {
  if (previous && !modes.some(([id]) => previous.match === id)) {
    if (mode === 'original' && value === previous.uri) return previous
    if (previous.match != null && previous.match !== 0) throw new RangeError()
  }
  if (previous && value === previous.uri && previous.match === mode) return previous
  if (value === '') return null
  if (typeof value !== 'string' || /[\u0000-\u0020\u007f]/.test(value)) throw new RangeError()
  let url
  try { url = new URL(value) } catch { throw new RangeError() }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new RangeError()
  if (mode === 'original' && previous && (previous.match == null || previous.match === 0)) {
    // A newly typed site must not inherit a broader default-domain policy.
    mode = 1
  }
  if (!modes.some(([id]) => mode === id)) throw new RangeError()
  return { uri: value, match: mode }
}

export function siteEditor(original = []) {
  const root = document.getElementById('sites')
  const add = document.getElementById('addSite')
  const records = new Map()
  const create = (previous, first = false) => {
    const row = document.createElement('div')
    row.className = 'siteRow'
    const address = document.createElement('input')
    if (first) address.id = 'uri'
    const url = previous?.uri ?? ''
    address.setAttribute('aria-label', t('url'))
    address.placeholder = 'https://'
    address.spellcheck = false
    address.autocomplete = 'off'
    address.inputMode = 'url'
    address.value = url
    const picker = document.createElement('select')
    picker.setAttribute('aria-label', t('siteMatch'))
    for (const [mode, label] of modes) picker.add(new Option(t(label), String(mode)))
    if (previous && !modes.some(([id]) => previous.match === id)) {
      picker.add(new Option(t('siteOriginal'), 'original'))
      picker.value = 'original'
    } else picker.value = String(previous?.match ?? 1)
    const readonly = previous && ((previous.match != null && previous.match !== 0 && picker.value === 'original')
      || typeof previous.uri !== 'string' || !/^https?:\/\//i.test(url) || address.value !== url)
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = t('fieldRemove')
    remove.onclick = () => {
      records.delete(row)
      row.remove()
      if (!records.size) create(null, true)
      root.querySelector('input').id = 'uri'
    }
    if (readonly) {
      address.readOnly = true
      picker.disabled = true
      remove.disabled = true
      address.title = t('fieldPreserved')
    }
    row.append(address, picker, remove)
    records.set(row, () => {
      if (readonly) return previous
      try {
        return siteRule(previous, address.value, picker.value === 'original' ? 'original' : Number(picker.value))
      } catch {
        address.focus()
        throw new RangeError()
      }
    })
    root.append(row)
    return address
  }
  if (original?.length) original.forEach((entry,index) => create(entry,index===0))
  else create(null,true)
  add.onclick = () => create(null).focus()
  return {
    read() { return [...records.values()].map(get => get()).filter(Boolean) },
    clear() {
      root.replaceChildren()
      records.clear()
      add.onclick = null
    },
  }
}

// The caller picks one property. Never enumerate user-defined keys, notes,
// government identifiers or arbitrary imported data as fillable fields.
const cardPurposes = {
  cardholderName:'cc-name', number:'cc-number', expMonth:'cc-exp-month', expYear:'cc-exp-year', code:'cc-csc',
}
const addressPurposes = {
  firstName:'given-name', middleName:'additional-name', lastName:'family-name',
  company:'organization', address1:'address-line1', address2:'address-line2', address3:'address-line3',
  city:'address-level2', state:'address-level1', postalCode:'postal-code', country:'country-name',
  phone:'tel', email:'email',
}
export function personalFields(item) {
  if (!item || (item.reprompt!=null && item.reprompt!==0) || item.organizationId!=null ||
      (item.collectionIds!=null && (!Array.isArray(item.collectionIds) || item.collectionIds.length)) ||
      (item.viewPassword!=null && item.viewPassword!==true) || item.deletedDate!=null) return []
  const source=item.type===3?item.card:item.type===4?item.identity:null
  if (!source || typeof source!=='object' || Array.isArray(source)) return []
  const allowed=item.type===3?cardPurposes:addressPurposes
  return Object.keys(allowed).filter(key=>{
    const value=source[key]
    return Object.hasOwn(source,key) && typeof value==='string' && value.trim() && value.length<=512 &&
      !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
  }).map(key=>({key,token:allowed[key],value:source[key]}))
}
