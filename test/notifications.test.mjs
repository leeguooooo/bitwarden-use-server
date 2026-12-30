import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './local.mjs'
import worker, { VaultEvents } from '../worker/index.js'
import { digest } from '../worker/auth.js'

function stub(env) {
  const sockets = []
  const state = {
    acceptWebSocket: (s) => sockets.push(s),
    getWebSockets: () => sockets,
    storage: {
      getAlarm() {
        return this.alarm ?? null
      },
      setAlarm(t) {
        this.alarm = t
      },
      get(k) {
        return this[k]
      },
      put(k, v) {
        this[k] = v
      },
      delete(k) {
        delete this[k]
      },
    },
  }
  const hub = new VaultEvents(state, env)
  env.EVENTS = {
    idFromName: (x) => x,
    get: () => ({
      fetch(url, init) {
        if (init.method === 'POST') return hub.fetch(new Request(url, init))
        return new Response(null, { headers: init.headers })
      },
    }),
  }
  return { state, hub }
}
function socket() {
  return {
    sent: [],
    serializeAttachment(v) {
      this.meta = v
    },
    deserializeAttachment() {
      return this.meta
    },
    close(code) {
      this.closed = code
    },
    send(message) {
      this.sent.push(message)
    },
  }
}

test('WebSocket upgrade requires an active session and forwards no bearer token', async (t) => {
  const { db, env } = fixture()
  t.after(() => db.close())
  const { state, hub } = stub(env)
  const query = (path = '/notifications/hub', token = 'synthetic') =>
    worker.fetch(
      new Request('https://test.invalid' + path + '?access_token=' + token, {
        headers: { Upgrade: 'websocket' },
      }),
      env,
    )
  assert.equal((await query()).status, 401)
  const id = crypto.randomUUID()
  const expires = Math.floor(Date.now() / 1000) + 60
  db.prepare("INSERT INTO owner VALUES(1,?,'synthetic@example.org','a','b','c','d','e',?,NULL)").run(
    id,
    new Date().toISOString(),
  )
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(await digest('synthetic'), 'refresh', expires)
  assert.equal((await query('/api/sync')).status, 401)
  const auth = await query()
  assert.equal(auth.headers.get('access'), await digest('synthetic'))
  const sockets = [socket(), socket()]
  for (const [i, ws] of sockets.entries()) {
    await hub.attach(ws, auth)
    const protocol = ['json', 'messagepack'][i]
    hub.webSocketMessage(ws, JSON.stringify({ version: 1, protocol }) + '\x1e')
    assert.equal(ws.meta.protocol, protocol)
    ws.sent.length = 0
  }
  const change = () => hub.fetch(new Request('https://events.local/change', { method: 'POST' }))
  await change()
  const scheduled = state.storage.alarm
  await change()
  assert.equal(state.storage.alarm, scheduled)
  assert.equal(sockets[0].sent.length, 0)
  await hub.alarm()
  await hub.alarm()
  assert.equal(sockets[0].sent.length, 1)
  const msg = JSON.parse(sockets[0].sent[0].slice(0, -1))
  assert.equal(msg.arguments[0].Type, 5)
  assert.equal(msg.arguments[0].Payload.UserId, id)
  assert.doesNotMatch(sockets[0].sent[0], /synthetic/)
  const [binary] = sockets[1].sent
  assert.ok(binary[0] & 128)
  assert.equal((binary[0] & 127) + (binary[1] << 7), binary.length - 2)
  assert.match(new TextDecoder().decode(binary), /ReceiveMessage/)
  db.prepare('UPDATE sessions SET access=?').run(await digest('rotated'))
  assert.equal((await query()).status, 401)
  assert.equal(
    (await query('/notifications/hub', 'rotated')).headers.get('access'),
    await digest('synthetic'),
  )
  await change()
  await hub.alarm()
  assert.equal(sockets[0].sent.length, 2)
  db.exec('DELETE FROM sessions')
  await change()
  await hub.alarm()
  assert.ok(sockets.every((ws) => ws.closed === 1008 && ws.sent.length === 2))
})
test('Expired sockets and unsupported protocols are closed', async () => {
  const { hub } = stub({})
  for (const expires of [Date.now() - 10, Date.now() + 10000]) {
    const ws = socket()
    await hub.attach(ws, { headers: new Headers({ expires: String(expires) }) })
    hub.webSocketMessage(ws, '{"version":1,"protocol":"xml"}\x1e')
    assert.equal(ws.closed, expires < Date.now() ? 1008 : 1002)
    assert.equal(ws.sent.length, 0)
  }
})
