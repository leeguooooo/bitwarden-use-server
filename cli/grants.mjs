// Site grants for unattended sign-in. The signed macOS agent keeps them; this
// command only asks. It never receives a password or a one-time code.
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const exits = {
  internal: 1, bad_request: 2, not_setup: 10, locked: 11, unreachable: 12, no_grant: 20, expired: 21,
  revoked: 22, stale: 23, site_mismatch: 24, caller_denied: 25, rate_limited: 26, held: 27, canceled: 30, waiting: 31, unsupported: 40,
}
const words = {
  internal: ['本机代理出错', 'The local agent failed.', 'ローカルエージェントでエラーが発生しました。'],
  bad_request: ['参数不对', 'Check the arguments.', '引数を確認してください。'],
  not_setup: ['请先在 KeyTomo 里连接密码库', 'Connect a vault in KeyTomo first.', '先に KeyTomo で保管庫に接続してください。'],
  locked: ['请先在 KeyTomo 里解锁', 'Unlock KeyTomo first.', '先に KeyTomo のロックを解除してください。'],
  unreachable: ['本机代理没有运行，请打开 KeyTomo', 'The local agent is not running. Open KeyTomo.', 'ローカルエージェントが動いていません。KeyTomo を開いてください。'],
  no_grant: ['没有这份授权', 'No such grant.', 'この許可はありません。'],
  expired: ['授权已到期', 'The grant has expired.', '許可の期限が切れています。'],
  revoked: ['授权已收回', 'The grant was revoked.', '許可は取り消されています。'],
  stale: ['密码可能改过，需要重新确认', 'The password may have changed. Confirm again.', 'パスワードが変わった可能性があります。もう一度確認してください。'],
  site_mismatch: ['网站与授权不一致', 'The site does not match the grant.', 'サイトが許可と一致しません。'],
  caller_denied: ['这个程序不能做这件事', 'This program may not do that.', 'このプログラムには許可されていません。'],
  rate_limited: ['次数太多，请稍后再试', 'Too many requests. Try later.', '回数が多すぎます。後で試してください。'],
  held: ['上次登录没有确认成功，这个网站先停着。重新申请后可以选择再试一次', 'The last sign-in was not confirmed, so this site is on hold. Request it again to be able to retry.', '前回のサインインを確認できなかったため、このサイトは停止中です。もう一度申請すると再試行を選べます。'],
  waiting: ['还没有人回答', 'Nobody has answered yet.', 'まだ回答がありません。'],
  canceled: ['没有得到本人确认', 'The owner did not confirm.', '本人の確認がありませんでした。'],
  unsupported: ['目前只支持 macOS', 'Only macOS is supported.', '対応しているのは macOS のみです。'],
}
const column = { zh: 0, en: 1, ja: 2 }

export class GrantError extends Error {
  constructor(code, message) { super(message ?? code); this.code = code in exits ? code : 'internal' }
}

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** The message for a command line, or null when it is not a valid one. */
export function grantMessage(cmd, input) {
  const args = [...input], values = {}
  const verb = cmd === 'grant' ? args.shift() : cmd
  const allowed = { status: [], accounts: ['site'], request: ['site', 'frame', 'item', 'project', 'reason', 'caller'], wait: ['timeout'],
    list: [], revoke: [], log: ['after'],
    answer: ['choice', 'device', 'signature'], devices: [], pair: ['device', 'name', 'key'], unpair: [] }
  if (!Object.hasOwn(allowed, verb) || (cmd !== 'grant') !== ['status', 'accounts'].includes(verb)) return null
  const rest = []
  while (args.length) {
    const arg = args.shift()
    if (arg === '--json') continue
    if (!arg.startsWith('--')) { rest.push(arg); continue }
    const name = arg.slice(2)
    if (!allowed[verb].includes(name) || name in values || !args.length) return null
    values[name] = args.shift()
  }
  for (const name of ['timeout', 'after']) {
    if (!(name in values)) continue
    if (!/^\d{1,9}$/.test(values[name])) return null
    values[name] = Number(values[name])
  }
  if (['answer', 'pair'].includes(verb) && allowed[verb].some(name => !values[name])) return null
  if (['answer', 'pair'].includes(verb) && !uuid.test(values.device)) return null
  if (['wait', 'revoke', 'answer', 'unpair'].includes(verb)) {
    if (rest.length !== 1 || !uuid.test(rest[0])) return null
    values[{ revoke: 'grant', unpair: 'device' }[verb] ?? 'requestId'] = rest[0]
  } else if (rest.length) return null
  if (['accounts', 'request'].includes(verb)) {
    // Typed addresses may carry a slash; the agent only takes an exact origin.
    for (const name of ['site', 'frame']) {
      if (!(name in values)) { if (name === 'site') return null; continue }
      let url
      try { url = new URL(values[name]) } catch { return null }
      if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
      values[name] = url.origin
    }
  }
  if (verb === 'request' && !uuid.test(values.item ?? '')) return null
  return { v: 1, op: verb, ...values }
}

export function ask(message, { path = join(homedir(), 'Library/Application Support/KeyTomo/agent.sock'), timeout = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = connect(path)
    let text = ''
    const fail = () => { socket.destroy(); reject(new GrantError('unreachable')) }
    const timer = setTimeout(fail, timeout)
    socket.setEncoding('utf8')
    socket.on('connect', () => socket.write(JSON.stringify(message) + '\n'))
    socket.on('data', part => {
      text += part
      if (!text.includes('\n')) return text.length > 4 << 20 ? fail() : undefined
      clearTimeout(timer)
      socket.destroy()
      let reply
      try { reply = JSON.parse(text.slice(0, text.indexOf('\n'))) } catch { return reject(new GrantError('internal')) }
      if (reply.ok !== true) return reject(new GrantError(reply.code, reply.message))
      resolve(reply)
    })
    socket.on('error', () => { clearTimeout(timer); fail() })
    socket.on('close', () => { clearTimeout(timer); reject(new GrantError('unreachable')) })
  })
}

function show(verb, reply, safe) {
  if (verb === 'status') return [reply.state, reply.reason, 'grants: ' + (reply.grants ?? 0)].filter(Boolean).join(' · ')
  if (verb === 'accounts') return reply.accounts.map(a => [a.item, a.title, a.username, a.totp ? 'otp' : '-', a.grant].map(safe).join('  ')).join('\n')
  if (verb === 'request') return reply.requestId ?? reply.grant + ' ' + reply.state
  if (verb === 'answer') return reply.state
  if (verb === 'pair') return reply.code
  if (verb === 'unpair') return 'ok'
  if (verb === 'devices') return reply.devices.map(d => [d.id, d.name, d.code].map(safe).join('  ')).join('\n')
  if (verb === 'wait') return reply.grant
  if (verb === 'list') return reply.grants.map(g => [g.id, g.state, g.title, g.site, g.project || '-', g.term, g.held ? 'held' : g.expiresAt].map(safe).join('  ')).join('\n')
  if (verb === 'revoke') return reply.grant + ' revoked'
  return reply.entries.map(e => [e.seq, e.at, e.event, e.site, e.outcome ?? e.code ?? (e.fields ?? []).join('+'), e.caller].map(x => safe(x ?? '-')).join('  ')).join('\n')
    + (reply.intact ? '' : '\n! records were changed or removed')
}

/** Runs one command and returns the exit code. */
export async function grantsCommand(cmd, args, { lang = 'en', safe = String, configured = false, platform = process.platform, print = console.log, warn = console.error, path } = {}) {
  const json = args.includes('--json')
  try {
    const message = grantMessage(cmd, args)
    if (!message) throw new GrantError('bad_request')
    let reply
    if (platform !== 'darwin') {
      if (message.op !== 'status') throw new GrantError('unsupported')
      reply = { v: 1, ok: true, state: configured ? 'locked' : 'not_setup', reason: 'grants_unsupported', grants: 0 }
    } else {
      try {
        reply = await ask(message, { ...(path && { path }), timeout: ((message.timeout ?? 0) + 15) * 1000 + (['wait', 'pair'].includes(message.op) && message.timeout === undefined ? 120_000 : 0) })
      } catch (e) {
        if (message.op !== 'status' || e.code !== 'unreachable') throw e
        reply = { v: 1, ok: true, state: configured ? 'unreachable' : 'not_setup', reason: 'agent_not_running', grants: 0 }
      }
    }
    print(json ? JSON.stringify(reply) : show(message.op, reply, safe))
    return 0
  } catch (e) {
    const code = e instanceof GrantError ? e.code : 'internal'
    const text = words[code][column[lang] ?? 1]
    if (json) print(JSON.stringify({ v: 1, ok: false, code, message: text }))
    else warn(text)
    return exits[code]
  }
}
