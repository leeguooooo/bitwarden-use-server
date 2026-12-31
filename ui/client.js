import { localDrafts, draftId, withCacheLock } from './drafts.js'
import { personalStorage, decryptAttachments, encryptAttachment } from './storage.js'
import { cacheId, cacheKey, decryptSnapshot, encryptSnapshot, deviceStorage } from './offline.js'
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
  #touch = null
  #email
  #pausedToken
  #expires = 0
  static touchSupported() {
    return (
      globalThis.__KEYTUFT_MAC__ === true &&
      ['tauri://localhost/', 'tauri://localhost/index.html'].includes(globalThis.location?.href) &&
      typeof globalThis.__TAURI_INTERNALS__?.invoke === 'function'
    )
  }
  async enableTouch(email) {
    if (!Vault.touchSupported() || !this.#key || !this.#token || this.#email !== email.trim().toLowerCase())
      throw Error('请先使用主密码登录')
    const generation = this.#generation
    const { enable } = await import('./biometric.js')
    if (generation !== this.#generation) throw Error('已锁定')
    const packet = await enable(this.origin, email, this.#key)
    if (generation !== this.#generation) throw Error('已锁定')
    this.#touch = packet
  }
  touchEnabled() {
    return !!this.#touch
  }
  suspend() {
    if (!this.#touch) return this.lock()
    this.#generation++
    this.#cacheKey = null
    this.#key?.fill(0)
    this.#key = null
    if (this.#token) this.#pausedToken = this.#token
    this.#token = null
  }
  async resume(email) {
    if (!this.#touch || !this.#pausedToken || this.#email !== email.trim().toLowerCase())
      throw Error('请使用主密码登录')
    if (Date.now() >= this.#expires) {
      await this.lock()
      throw Error('会话过期，请使用主密码登录')
    }
    const generation = ++this.#generation
    const { resume } = await import('./biometric.js')
    if (generation !== this.#generation) throw Error('已锁定')
    const key = await resume(this.origin, email, this.#touch)
    if (generation !== this.#generation || Date.now() >= this.#expires) {
      key.fill(0)
      throw Error('已锁定')
    }
    this.#key = key
    this.#token = this.#pausedToken
    this.#pausedToken = null
  }
  #storage
  #cacheId
  #cacheKey
  #snapshot
  #canCreateOffline = false
  get canCreateOffline() { return this.offline && this.#canCreateOffline }
  #generationOfRead = 0
  cachedAt = null
  cacheError = null
  get offline() {
    return this.#snapshot != null
  }
  constructor(url, storage = deviceStorage()) {
    this.#storage = storage
    Object.defineProperty(this, 'origin', { value: endpoint(url), enumerable: true })
  }
  // Only an authenticated online session can use this device's generation log.
  // Its key is derived from the vault key, never the offline unlock material.
  #historyEpoch = 0
  async generated(action, arg) {
    const epoch = this.#historyEpoch
    const generation = this.#generation
    const store = this.#storage
    const id = 'kt:generated:v1:' + this.#cacheId
    const check = () => {
      if (epoch !== this.#historyEpoch || !store || !this.#key || !this.#cacheId || !this.#token || this.offline ||
          generation !== this.#generation || Date.now() >= this.#expires) throw Error('已锁定')
    }
    check()
    if (action === 'clear') {
      this.#historyEpoch++
      store.removeItem(id)
      return
    }
    const previous = store.getItem(id)
    if (previous !== null && previous.length > 32768) throw Error()
    const key = await cacheKey(this.#key, id)
    const rows = previous === null ? [] : (await decryptSnapshot(key, id, previous)).items
    const now = Date.now()
    const fresh = row => row.at <= Date.now() && Date.now() - row.at < 86400000
    const items = rows.filter(fresh)
    if (action === 'add') {
      if (!['password', 'pin', 'words'].includes(arg.mode) ||
          typeof arg.value !== 'string' || !/^[!-~]{1,256}$/.test(arg.value)) throw Error()
      items.unshift({ id: crypto.randomUUID(), at: now, mode: arg.mode, value: arg.value })
      items.splice(10)
    } else if (!['list', 'recover'].includes(action)) throw Error()
    const changed = action === 'add' || rows.length !== items.length
    const encrypted = changed && items.length
      ? await encryptSnapshot(key, id, items, new Date(now).toISOString()) : null
    check()
    if (previous !== store.getItem(id)) throw Error()
    if (changed) {
      if (encrypted) store.setItem(id, encrypted)
      else store.removeItem(id)
    }
    if (action === 'recover') {
      const row = items.find(item => item.id === arg && fresh(item))
      if (!row) throw Error()
      return row.value
    }
    return items.map(({ id, at, mode }) => ({ id, at, mode }))
  }
  async team() {
    const generation = this.#generation
    const { teamClient } = await import('./team-client.js')
    const getKey = () => {
      if (this.offline || !this.#key || !this.#token || this.#generation !== generation)
        throw Error('请先在线登录')
      return this.#key
    }
    getKey()
    return teamClient(this, getKey)
  }
  storage() {
    const generation = this.#generation
    return personalStorage(this, () => {
      if (generation !== this.#generation || !this.#key || this.offline) throw Error('已锁定')
      return this.#key
    })
  }
  async request(path, method = 'GET', body, headers = {}) {
    if (this.offline) throw Error('离线模式只读')
    const token = this.#token
    if (token) headers.authorization = 'Bearer ' + token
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
    if (!res.ok && res.status === 400 && path === '/identity/connect/token') {
      const error = await res.json().catch(() => null)
      if (error?.TwoFactorProviders?.some((p) => String(p) === '0')) {
        throw Object.assign(Error('需要动态验证码或恢复码'), { code: 'MFA_REQUIRED' })
      }
    }
    if (
      res.status === 401 &&
      token &&
      path !== '/v1/logout' &&
      (this.#token === token || this.#pausedToken === token)
    ) {
      // Never lock a newer session in response to a delayed old request.
      this.#token = this.#pausedToken = null
      this.lock()
      this.onSessionEnded?.()
      throw Object.assign(Error('请重新登录'), { code: 'SESSION_ENDED' })
    }
    if (path.startsWith('/v1/security/') && res.status === 403) {
      throw Object.assign(Error('请检查当前主密码和验证码，或重新登录'), { httpStatus: 403 })
    }
    if (!res.ok)
      throw Object.assign(Error(
        {
          400: '登录或参数错误',
          401: '请重新登录',
          403: '初始化码无效',
          409: '数据已变更，请刷新',
          422: '不支持的条目',
          429: '请求过多，请稍后再试',
        }[res.status] || '服务错误 ' + res.status,
      ), { httpStatus: res.status })
    return res.json()
  }
  async setup(email, pass, code) {
    return this.request('/v1/setup', 'POST', await registration(email, pass), { 'x-setup': code })
  }
  security() {
    return this.request('/v1/security')
  }
  async loginDenials() {
    const generation=this.#generation
    if (!this.#key || !this.#token || this.offline) throw Error('请先在线登录')
    const {readDenials}=await import('./activity.js')
    if (generation!==this.#generation) throw Error('已锁定')
    const result=await this.request('/v1/login-denials')
    if (generation!==this.#generation) throw Error('已锁定')
    return readDenials(result)
  }
  async sessionEvents(options) {
    const generation=this.#generation
    const active=()=>generation===this.#generation && !!this.#key && !!this.#token && !this.offline
    const {readActivity}=await import('./activity.js')
    return readActivity(path=>this.request(path),active,options)
  }
  async sessions() {
    if (!this.#token || !this.#key) throw Error('请先在线登录')
    const result = await this.request('/v1/devices')
    if (!Array.isArray(result.data) || result.data.some(row => !/^[0-9a-f]{32}$/.test(row?.id)
      || typeof row.current !== 'boolean')) throw Error('服务异常')
    return result.data
  }
  async revokeSession(id) {
    if (!this.#token || !this.#key) throw Error('请先在线登录')
    if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw Error('登录或参数错误')
    const result = await this.request('/v1/devices/' + id, 'DELETE')
    if (result?.revoked !== true) throw Error('服务异常')
    return result
  }
  async beginTotp() {
    if (!this.#key || !this.#token || !this.#email) throw Error('请先在线登录')
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    const secret = Array.from(random(32), (v) => alphabet[v & 31]).join('')
    const recoveryCodes = Array.from({ length: 8 }, () =>
      Array.from(random(16), (v) => v.toString(16).padStart(2, '0')).join(''),
    )
    const label = encodeURIComponent(this.#email)
    return {
      secret,
      recoveryCodes,
      uri: 'otpauth://totp/KeyTomo:' + label + '?secret=' + secret + '&issuer=KeyTomo',
    }
  }
  enableTotp(pass, enrollment, code) {
    return this.#change('enable', pass, {
      secret: enrollment.secret,
      recoveryCodes: enrollment.recoveryCodes,
      code,
    })
  }
  disableTotp(pass, code = '') {
    return this.#change('disable', pass, { code })
  }
  revokeSessions(pass, code = '') {
    return this.#change('revoke', pass, { code })
  }
  async resetAccess(pass, confirmation, code = '') {
    if (confirmation !== 'RESET') throw Error('登录或参数错误')
    return this.#change('reset-access', pass, { confirmation, code })
  }
  async deleteAccount(pass, confirmation, code = '') {
    if (confirmation !== 'DELETE') throw Error('请输入 DELETE 确认永久删除')
    return this.#change('delete', pass, { confirmation, code })
  }
  async changePassword(pass, newPass, code = '') {
    if (typeof newPass !== 'string' || newPass.trim().length < 14) throw Error('新主密码至少 14 个字符')
    if (pass === newPass) throw Error('新旧主密码不能相同')
    return this.#change('password', pass, { code }, newPass)
  }
  async #change(action, pass, params, newPass) {
    const generation=this.#generation
    const run=()=>{
      if (generation!==this.#generation) throw Error('已锁定')
      if (action==='password' && this.hasDrafts()) throw Error('请先处理或丢弃本机草稿')
      return this.#changeUnderLock(action,pass,params,newPass)
    }
    if (!this.#storage || !this.#cacheId || !['password','reset-access','delete'].includes(action)) return run()
    return withCacheLock(this.#cacheId,run)
  }
  async #changeUnderLock(action, pass, params, newPass) {
    if (!this.#token || !this.#key || !this.#email || this.offline) throw Error('请先在线登录')
    const generation = this.#generation
    const email = this.#email
    const current = await identity(email, pass)
    current.wrap.fill(0)
    if (generation !== this.#generation) throw Error('已锁定')
    if (newPass) {
      const next = await identity(email, newPass)
      try {
        if (generation !== this.#generation) throw Error('已锁定')
        params.key = await seal(next.wrap, this.#key)
        params.newHash = next.hash
      } finally {
        next.wrap.fill(0)
      }
    }
    if (generation !== this.#generation) throw Error('已锁定')
    const token = this.#token
    let reply
    try {
      reply = await this.request('/v1/security/' + action, 'POST', {
        currentHash: current.hash,
        ...params,
      })
      if (action === 'reset-access' && (reply?.locked !== true || reply?.reset !== true)) throw Error()
    } catch (error) {
      if (action !== 'reset-access' || error?.code === 'SESSION_ENDED' ||
          (error?.httpStatus >= 400 && error?.httpStatus < 500)) throw error
      // A missing response may follow a committed reset. Do not issue it again,
      // and never clear a different session that has since logged in.
      if (this.#token === token || this.#pausedToken === token) {
        try { if (this.#cacheId) this.#storage?.removeItem('kt:generated:v1:' + this.#cacheId) } catch {}
        try { if (this.#cacheId) this.#storage?.removeItem(draftId(this.#cacheId)) } catch {}
        try { if (this.#cacheId) this.#storage?.removeItem(this.#cacheId) } catch {}
        this.lock()
        this.onSessionEnded?.()
      }
      throw Error('无法确认撤销结果，请重新登录核对会话和链接，并检查本机离线副本。')
    }
    if (action === 'delete' && reply?.deleted !== true) throw Error('请重新登录')
    // The server has already ended every session, including this one.
    if (generation === this.#generation || this.#pausedToken === token || this.#token === token) {
      this.#token = this.#pausedToken = null
      this.lock()
    }
    const result = action === 'delete' ? { deleted: true, locked: true } : { locked: true }
    if (action === 'password' || action === 'delete' || action === 'reset-access') {
      if (!this.#storage) {
        // CLI has no local snapshots. A WebView may instead have denied storage access.
        return typeof window === 'undefined' ? result : { ...result, clearOfflineManually: true }
      }
      try {
        try { this.#storage.removeItem('kt:generated:v1:' + await cacheId(this.origin, email)) }
        finally { this.#removeCache(await cacheId(this.origin,email),action!=='password') }
      } catch {
        return { ...result, clearOfflineManually: true }
      }
    }
    return result
  }
  hasDrafts() {
    return !!(this.#cacheId && this.#storage && this.#storage.getItem(draftId(this.#cacheId)) != null)
  }
  drafts() {
    const generation=this.#generation
    return localDrafts(this, () => {
      if (!this.#storage || !this.#cacheId || generation!==this.#generation ||
          (!this.offline && (!this.#token || !this.#key))) throw Error('已锁定')
      return {storage:this.#storage, key:this.#cacheKey, cache:this.#cacheId, snapshot:this.#snapshot}
    }, itemId => this.#read(false,true,itemId), async (draft,checkOnly=false) => {
      if (generation!==this.#generation || this.offline || !this.#key || !this.#token) throw Error('已锁定')
      const proof=await open(this.#key,draft.binding).catch(()=>null)
      if (generation!==this.#generation || !this.#token || this.offline) throw Error('已锁定')
      if (!proof || new TextDecoder().decode(proof)!=='KeyTomo offline create v1 '+this.#cacheId)
        throw Error('此草稿不属于当前密码库，请核对原库')
      if (checkOnly) return this.request('/v1/draft-items/'+draft.request)
      return this.#save(draft.after,null,null,draft.request)
    })
  }
  async hasOffline(email) {
    try {
      return !!this.#storage?.getItem(await cacheId(this.origin, email))
    } catch {
      return false
    }
  }
  async disableOffline(email) {
    const id = await cacheId(this.origin, email)
    return withCacheLock(id,()=>this.#removeCache(id,false))
  }
  #removeCache(id,clearDrafts) {
    if (!this.#storage) throw Error('当前环境无法使用离线缓存')
    if (!clearDrafts && this.#storage.getItem(draftId(id)) != null) throw Error('请先处理或丢弃本机草稿')
    this.#storage.removeItem(id)
    if (clearDrafts) this.#storage.removeItem(draftId(id))
    if (id === this.#cacheId) {
      this.#generationOfRead++
      this.cachedAt = this.cacheError = null
      if (this.offline) this.lock()
    }
  }
  async enableOffline() {
    if (!this.#token || this.offline) throw Error('请先在线登录')
    if (!this.#storage || !this.#cacheKey) throw Error('当前环境无法使用离线缓存')
    await this.#read(true)
    return this.cachedAt
  }
  async unlockOffline(email, pass) {
    if (this.#token) throw Error('请先锁定在线密码库')
    this.lock()
    const generation = this.#generation
    const id = await cacheId(this.origin, email)
    const value = this.#storage?.getItem(id)
    if (!value) throw Error('此账号尚未启用离线缓存')
    const { wrap } = await identity(email, pass)
    try {
      const key = await cacheKey(wrap, id)
      const { at, binding } = await decryptSnapshot(key, id, value)
      if (generation !== this.#generation || value !== this.#storage.getItem(id)) throw Error()
      this.#cacheId = id
      this.#cacheKey = key
      this.#snapshot = value
      this.#canCreateOffline = !!binding
      this.cachedAt = at
    } catch {
      throw Error('无法离线解锁，请检查主密码或重新在线同步')
    } finally {
      wrap.fill(0)
    }
  }
  async unlock(email, pass, code = '') {
    this.lock()
    const generation = this.#generation
    const { hash, wrap } = await identity(email, pass)
    if (generation !== this.#generation) {
      wrap.fill(0)
      throw Error('已锁定')
    }
    let data, key, localKey, id
    try {
      data = await this.request(
        '/identity/connect/token',
        'POST',
        new URLSearchParams({
          grant_type: 'password',
          client_id: 'cli',
          scope: 'api offline_access',
          username: email,
          password: hash,
          ...(code ? { twoFactorProvider: '0', twoFactorToken: code.trim() } : {}),
          deviceIdentifier: crypto.randomUUID(),
          deviceType: '8',
          deviceName: 'KeyTomo',
        }),
      )
      key = await open(wrap, data.Key)
      id = await cacheId(this.origin, email)
      // Offline support is optional. Unsupported WebViews can still log in online.
      localKey = this.#storage ? await cacheKey(wrap, id).catch(() => null) : null
    } finally {
      wrap.fill(0)
    }
    if (generation !== this.#generation) {
      key.fill(0)
      throw Error('已锁定')
    }
    this.#cacheKey = localKey
    this.#cacheId = id
    this.#key = key
    this.#token = data.access_token
    this.#email = email.trim().toLowerCase()
    this.#expires = Date.now() + Number(data.expires_in || 0) * 1000
  }
  lock() {
    this.#generation++
    if (this.#touch) {
      this.#touch = null
      import('./biometric.js').then((m) => m.disable()).catch(() => {})
    }
    this.#token ??= this.#pausedToken
    this.#pausedToken = null
    this.#email = null
    this.#expires = 0
    const done = this.#token ? this.request('/v1/logout', 'POST').catch(() => {}) : null
    this.#token = null
    this.#key?.fill(0)
    this.#key = null
    this.#canCreateOffline = false
    this.#snapshot = this.#cacheKey = this.#cacheId = null
    this.cachedAt = this.cacheError = null
    return done
  }
  async list() {
    if (!this.offline) return this.#read(false)
    const generation = this.#generation
    const { items } = await decryptSnapshot(this.#cacheKey, this.#cacheId, this.#snapshot)
    if (generation !== this.#generation) throw Error('已锁定')
    return items
  }
  async readCommitted(row) {
    if (!this.#token || !this.#key || this.offline || !/^[a-f0-9-]{36}$/.test(row?.id) || !row.key)
      throw Error('数据已变更，请刷新')
    const generation=this.#generation
    const current=await this.request('/v1/items/'+row.id)
    if (generation!==this.#generation || current.id!==row.id || current.key!==row.key ||
        current.revisionDate!==row.revisionDate) throw Error('数据已变更，请刷新')
    const key=await open(this.#key,current.key)
    try {
      const result=await decryptAttachments(key,await transform(key,current,true))
      if (generation!==this.#generation) throw Error('已锁定')
      return result
    } finally { key.fill(0) }
  }
  async #read(enable, locked = false, itemId = null) {
    const generation = this.#generation,
      read = itemId ? null : ++this.#generationOfRead
    // A status check reads only the acknowledged item. A partial read
    // must never replace the full offline snapshot or cancel a refresh.
    const id = itemId ? null : this.#cacheId
    const data = itemId ? [await this.request('/v1/items/'+itemId)] : (await this.request('/v1/items')).data
    const items = []
    for (const item of data) {
      if (generation !== this.#generation) throw Error('已锁定')
      const key = item.key ? await open(this.#key, item.key) : this.#key
      items.push(await decryptAttachments(key, await transform(key, item, true)))
    }
    if (generation !== this.#generation) throw Error('已锁定')
    if (id && this.#storage && read === this.#generationOfRead) {
      this.cacheError = null
      try {
        const refreshCache = async () => {
          if (generation !== this.#generation || read !== this.#generationOfRead) throw Error()
          const previous = this.#storage.getItem(id)
          if (previous && !this.#cacheKey) {
            this.cacheError = '本次仅更新在线数据，请用主密码重新解锁以更新离线快照'
          } else if (enable || previous) {
            const pending=this.#storage.getItem(draftId(id))
            if (pending != null) await decryptSnapshot(this.#cacheKey,draftId(id),pending)
            const at = new Date().toISOString()
            const binding = await seal(this.#key, new TextEncoder().encode('KeyTomo offline create v1 '+id))
            const next = await encryptSnapshot(this.#cacheKey, id, items, at, binding)
            if (
              generation !== this.#generation ||
              read !== this.#generationOfRead ||
              previous !== this.#storage.getItem(id)
            )
              throw Error()
            this.#storage.setItem(id, next)
            this.cachedAt = at
          }
        }
        if (locked) await refreshCache()
        else await withCacheLock(id,refreshCache)
      } catch {
        if (generation === this.#generation && read === this.#generationOfRead)
          this.cacheError = '离线缓存未更新，请检查本机存储空间和权限'
        if (enable) throw Error(this.cacheError || '离线缓存操作已取消')
      }
    }
    if (generation !== this.#generation) throw Error('已锁定')
    if (enable && read !== this.#generationOfRead) throw Error('离线缓存操作已取消')
    return items
  }
  async save(item) {
    return this.#save(item)
  }
  async saveDocument(item, file) {
    if (!item || item.type !== 2 || item.id != null || item.key != null || item.attachments?.length || !file)
      throw Error('不支持的条目')
    return this.#save(item, file)
  }
  backupSession() {
    const generation=this.#generation
    return ()=>generation===this.#generation && !!this.#token && !!this.#key && !this.offline
  }
  async saveWithFiles(item, files) {
    if (!item || item.id!=null || item.key!=null || item.attachments?.length ||
        !files || typeof files[Symbol.iterator]!=='function') throw Error('不支持的条目')
    return this.#save(item,null,files)
  }
  async #save(item, documentFile, files, draftRequest) {
    const generation = this.#generation
    if (this.offline) throw Error('离线模式只读')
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
    let body, file
    try {
      body = await transform(key, editable, false)
      if (generation !== this.#generation) throw Error('已锁定')
      body.key = item.key || (await seal(this.#key, key))
      if (files) {
        const path='/v1/attachment-sets/'+crypto.randomUUID()
        const ids=new Set()
        const active=()=>generation===this.#generation && this.#token && !this.offline
        try {
          for (const source of files) {
            if (!active()) throw Error('已锁定')
            const encrypted=await encryptAttachment(key,source)
            if (!active()) throw Error('已锁定')
            const receipt=await this.request(path+'/'+ids.size,'PUT',encrypted)
            if (typeof receipt?.id!=='string' || !/^[a-f0-9-]{36}$/.test(receipt.id) ||
                ids.has(receipt.id) || !active()) throw Error('数据已变更，请刷新')
            ids.add(receipt.id)
          }
          if (!ids.size || !active()) throw Error('不支持的条目')
          body.folderId=item.folderId ?? null
          const row=await this.request(path,'POST',{item:body,files:[...ids]})
          if (!active() || !row?.id || row.key!==body.key || row.attachments?.length!==ids.size ||
              !row.attachments.every(f=>ids.delete(f.id))) throw Error('数据已变更，请刷新')
          return row
        } catch(error) {
          // Never retry commit or remove a possibly committed parent.
          if (active()) await this.request(path,'DELETE').catch(()=>{})
          throw error
        }
      }
      if (documentFile) file = await encryptAttachment(key,documentFile)
      if (generation !== this.#generation) throw Error('已锁定')
    } finally {
      key.fill(0)
    }
    body.folderId = item.folderId ?? null
    if (draftRequest) return this.request('/v1/draft-items/'+draftRequest,'PUT',body)
    if (file) return this.request('/v1/documents', 'POST', {item:body,file})
    return item.id
      ? this.request('/v1/items/' + item.id, 'PUT', body, { 'if-match': item.revisionDate })
      : this.request('/v1/items', 'POST', body)
  }
  #versionsPath(item) {
    if (!this.#token || !this.#key || this.offline) throw Error('请先在线登录')
    if (!/^[a-f0-9-]{36}$/.test(item?.id) || !item.revisionDate) throw Error('登录或参数错误')
    return '/v1/items/' + item.id + '/versions'
  }
  async versions(item) {
    const generation = this.#generation
    const result = await this.request(this.#versionsPath(item))
    if (generation !== this.#generation) throw Error('已锁定')
    if (result.revisionDate !== item.revisionDate) throw Error('数据已变更，请刷新')
    return result
  }
  async versionTracking(item, enable) {
    if (typeof enable !== 'boolean') throw Error('登录或参数错误')
    return this.request(this.#versionsPath(item), enable ? 'POST' : 'DELETE', undefined, {
      'if-match': item.revisionDate,
    })
  }
  async readVersion(item, id) {
    if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw Error('登录或参数错误')
    const generation = this.#generation
    const row = await this.request(this.#versionsPath(item) + '/' + id)
    if (generation !== this.#generation) throw Error('已锁定')
    if (row.id !== item.id || !row.revisionDate) throw Error('数据已变更，请刷新')
    const key = row.key ? await open(this.#key, row.key) : this.#key
    try {
      const source = await transform(key, row, true)
      if (generation !== this.#generation) throw Error('已锁定')
      const { name, favorite, type, notes, login, card, identity, sshKey, secureNote, fields, passwordHistory } = source
      return { name, favorite, type, notes, login, card, identity, sshKey, secureNote, fields, passwordHistory, folderId: source.folderId ?? null }
    } finally {
      if (row.key) key.fill(0)
    }
  }
  async restoreVersion(item, id, expectedFolderId = undefined) {
    const generation = this.#generation
    const snapshot = await this.readVersion(item, id)
    if (generation !== this.#generation) throw Error('已锁定')
    if (snapshot.login?.fido2Credentials?.length || item.login?.fido2Credentials?.length ||
        (!item.key && item.attachments?.length)) throw Error('不支持的条目')
    // undefined keeps today's folder. Explicit null restores an unfiled item.
    // Bind approval to the previewed ID. The server checks folder existence
    // and the current item revision together at write time.
    if (expectedFolderId !== undefined && expectedFolderId !== snapshot.folderId)
      throw Error('数据已变更，请刷新')
    const folderId = expectedFolderId === undefined ? item.folderId : expectedFolderId
    return this.save({ ...snapshot, id: item.id, key: item.key, folderId, revisionDate: item.revisionDate })
  }
  #shelfPath(bucket, item, action) {
    if (!this.#token || this.offline || !this.#key) throw Error('请先在线登录')
    if (!['archive', 'trash'].includes(bucket)) throw Error('登录或参数错误')
    const base = '/v1/shelf/' + bucket
    if (!action) return base
    if (!/^[0-9a-f-]{36}$/.test(item?.id) || typeof item?.revisionDate !== 'string' ||
        !item.revisionDate) throw Error('登录或参数错误')
    return base + '/' + item.id + (action === 'purge' ? '' : '/' + action)
  }
  async shelf(bucket) {
    const generation = this.#generation
    const { data } = await this.request(this.#shelfPath(bucket))
    const result = []
    for (const row of data) {
      if (generation !== this.#generation) throw Error('已锁定')
      const key = row.key ? await open(this.#key, row.key) : this.#key
      try {
        const name = new TextDecoder().decode(await open(key, row.name))
        const { id, type, revisionDate, storedAt, expiresAt } = row
        result.push({ id, type, revisionDate, storedAt, expiresAt, name })
      } finally {
        if (row.key) key.fill(0)
      }
    }
    if (generation !== this.#generation) throw Error('已锁定')
    return result
  }
  async #moveShelved(item, bucket, action) {
    const path = this.#shelfPath(bucket, item, action)
    return this.request(path, action === 'purge' ? 'DELETE' : 'POST', undefined, {
      'if-match': item.revisionDate,
    })
  }
  shelve(item, bucket) {
    return this.#moveShelved(item, bucket, 'move')
  }
  restoreShelved(item, bucket) {
    return this.#moveShelved(item, bucket, 'restore')
  }
  purgeShelved(item, bucket) {
    return this.#moveShelved(item, bucket, 'purge')
  }
  async remove(item) {
    return this.request('/v1/items/' + item.id, 'DELETE', undefined, { 'if-match': item.revisionDate })
  }
}
