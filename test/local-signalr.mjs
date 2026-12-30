// Optional test transport. Real TLS and WebSocket framing; emulate the
// Durable Object lifecycle without deploying or storing access tokens.
import worker, { VaultEvents } from '../worker/index.js'
export async function bridge(tls, env, origin) {
  const { WebSocketServer } = await import(process.env.WS_MODULE)
  const wss = new WebSocketServer({ noServer: true })
  const state = {
    sockets: new Set(),
    getWebSockets() {
      return [...this.sockets]
    },
    acceptWebSocket(ws) {
      this.sockets.add(ws)
    },
    storage: {
      data: new Map(),
      get(k) {
        return this.data.get(k)
      },
      put(k, v) {
        this.data.set(k, v)
      },
      delete(k) {
        this.data.delete(k)
      },
      getAlarm() {
        return this.when ?? null
      },
      setAlarm(when) {
        clearTimeout(this.timer)
        this.when = when
        this.timer = setTimeout(
          async () => {
            this.when = null
            await events.alarm()
          },
          Math.max(0, when - Date.now()),
        )
        this.timer.unref()
      },
    },
  }
  const events = new VaultEvents(state, env)
  env.EVENTS = {
    idFromName: (id) => id,
    get: () => ({
      fetch(url, init) {
        return init.method === 'POST'
          ? events.fetch(new Request(url, init))
          : new Response(null, { headers: init.headers })
      },
    }),
  }
  tls.on('upgrade', async (req, socket, head) => {
    const res = await worker.fetch(new Request(origin + req.url, { headers: req.headers }), env)
    if (!res.ok || !res.headers.get('access')) return socket.destroy()
    wss.handleUpgrade(req, socket, head, (ws) => {
      const send = ws.send.bind(ws)
      ws.send = (data, ...args) => {
        console.log('Sent signal bytes', data.length)
        return send(data, ...args)
      }
      ws.on('close', (code) => console.log('Signal closed', code))
      ws.serializeAttachment = (value) => {
        ws.data = value
      }
      ws.deserializeAttachment = () => ws.data
      ws.on('close', () => state.sockets.delete(ws))
      ws.on('error', () => state.sockets.delete(ws))
      ws.on('message', (data, binary) => events.webSocketMessage(ws, binary ? data : data.toString()))
      void events.attach(ws, res)
    })
  })
  return state
}
