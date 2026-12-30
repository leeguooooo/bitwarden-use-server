import { identity, registration, random, seal, open, transform } from './crypto.js'
export function endpoint(url) {
  const u = new URL(url)
  if (
    (u.protocol !== 'https:' &&
      !(u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname))) ||
    u.username ||
    u.password ||
    u.pathname !== '/' ||
    u.search ||
    u.hash
  )
    throw Error('请输入 HTTPS 服务根地址')
  return u.origin
}
export class Vault {
  #key
  #token
  #generation = 0
  constructor(url) {
    this.origin = endpoint(url)
  }
  async request(path, method = 'GET', body, headers = {}) {
    if (this.#token) headers.authorization = 'Bearer ' + this.#token
    if (body && !(body instanceof URLSearchParams)) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(body)
    }
    const res = await fetch(this.origin + path, {
      method,
      body,
      headers,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(30000),
    })
    if (!res.ok)
      throw Error(
        {
          400: '登录或参数错误',
          401: '请重新登录',
          403: '初始化码无效',
          409: '数据已变更，请刷新',
          422: '不支持的条目',
          429: '请求过多，请稍后再试',
        }[res.status] || '服务错误 ' + res.status,
      )
    return res.json()
  }
  async setup(email, pass, code) {
    return this.request('/v1/setup', 'POST', await registration(email, pass), { 'x-setup': code })
  }
  async unlock(email, pass) {
    const generation = ++this.#generation
    const { hash, wrap } = await identity(email, pass)
    const data = await this.request(
      '/identity/connect/token',
      'POST',
      new URLSearchParams({
        grant_type: 'password',
        client_id: 'cli',
        scope: 'api offline_access',
        username: email,
        password: hash,
        deviceIdentifier: crypto.randomUUID(),
        deviceType: '8',
        deviceName: 'BWU',
      }),
    )
    const key = await open(wrap, data.Key)
    if (generation !== this.#generation) {
      key.fill(0)
      throw Error('已锁定')
    }
    this.#key = key
    this.#token = data.access_token
  }
  lock() {
    this.#generation++
    const done = this.#token ? this.request('/v1/logout', 'POST').catch(() => {}) : null
    this.#token = null
    this.#key?.fill(0)
    this.#key = null
    return done
  }
  async list() {
    const { data } = await this.request('/v1/items')
    const items = []
    for (const item of data) {
      const key = item.key ? await open(this.#key, item.key) : this.#key
      items.push(await transform(key, item, true))
    }
    return items
  }
  async save(item) {
    const key = item.key ? await open(this.#key, item.key) : random(64)
    // Only send fields covered by the vault codec. Avoid echoing plaintext
    // annotations, stale client metadata or IDs from a foreign vault.
    const editable = { type: item.type, favorite: !!item.favorite }
    for (const k of [
      'name',
      'notes',
      'login',
      'card',
      'identity',
      'sshKey',
      'secureNote',
      'fields',
      'passwordHistory',
    ]) {
      if (item[k] != null) editable[k] = item[k]
    }
    const body = await transform(key, editable, false)
    body.key = item.key || (await seal(this.#key, key))
    return item.id
      ? this.request('/v1/items/' + item.id, 'PUT', body, { 'if-match': item.revisionDate })
      : this.request('/v1/items', 'POST', body)
  }
  async remove(item) {
    return this.request('/v1/items/' + item.id, 'DELETE', undefined, { 'if-match': item.revisionDate })
  }
}
