import { matches } from './tools.js'

export async function fillLogin(api, tab, item, stillSelected) {
  const changed = () => {
    throw Error('页面或账号已变更，请重新选择')
  }
  if (!Number.isInteger(tab?.id) || !matches(item, tab.url) || !item.login.password || !stillSelected())
    changed()
  async function check() {
    const [live] = await api.tabs.query({ active: true, currentWindow: true })
    if (!stillSelected() || live?.id !== tab.id || live.url !== tab.url || live.pendingUrl) changed()
  }
  await check()
  // Bind the credential injection to one specific top-level document.
  const [page] = await api.scripting.executeScript({
    target: { tabId: tab.id, frameIds: [0] },
    world: 'ISOLATED',
    func: () => location.href,
  })
  if (!page?.documentId || page.frameId !== 0 || page.result !== tab.url) changed()
  await check()
  const [answer] = await api.scripting.executeScript({
    target: { tabId: tab.id, documentIds: [page.documentId] },
    world: 'ISOLATED',
    func: fillForm,
    args: [tab.url, item.login.username || '', item.login.password],
  })
  if (!answer?.result) throw Error('请检查当前页面是否只有一个安全的登录表单')
}

// Chrome serializes this function. Keep it independent of module scope.
export function fillForm(expected, user, secret) {
  function onPage() {
    return self === top && !document.hidden && location.protocol === 'https:' && location.href === expected
  }
  function visible(i) {
    if (
      !i.isConnected ||
      i.matches(':disabled, [readonly]') ||
      i.closest('[hidden],[inert],[aria-hidden=true]')
    )
      return false
    const rect = i.getBoundingClientRect()
    if (
      rect.width < 8 ||
      rect.height < 8 ||
      rect.right <= 0 ||
      rect.bottom <= 0 ||
      rect.left >= innerWidth ||
      rect.top >= innerHeight
    )
      return false
    for (let node = i; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.visibility !== 'visible' || style.opacity === '0') return false
    }
    return true
  }
  function safeForm(form) {
    if (!form) return true
    const read = (key) => Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, key).get.call(form)
    if (read('method') !== 'post' || new URL(read('action')).origin !== location.origin) return false
    return ![...read('elements')].some((i) => i.hasAttribute('formaction') || i.hasAttribute('formmethod'))
  }
  if (!onPage()) return false
  const fields = [...document.querySelectorAll('input[type=password]')].filter(visible)
  if (fields.length !== 1) return false
  const pwd = fields[0],
    form = pwd.form
  const valid = () =>
    onPage() &&
    pwd.form === form &&
    pwd.type === 'password' &&
    visible(pwd) &&
    !/new-password|one-time-code/.test(pwd.autocomplete) &&
    safeForm(form)
  if (!valid()) return false
  const candidates = [...document.querySelectorAll('input')].filter(
    (i) =>
      i.form === form &&
      visible(i) &&
      ['text', 'email'].includes(i.type) &&
      (!i.autocomplete || /^(on|off|username|email)$/.test(i.autocomplete)),
  )
  const names = candidates.filter((i) => i.autocomplete === 'username')
  if (names.length > 1 || (!names.length && candidates.length > 1)) return false
  const login = names[0] || candidates[0]
  function set(i, value) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, value)
    for (const type of ['input', 'change']) i.dispatchEvent(new Event(type, { bubbles: true }))
  }
  if (login && user) set(login, user)
  if (!valid() || (login && user && (!login.isConnected || login.form !== form || login.value !== user)))
    return false
  set(pwd, secret)
  return true
}
