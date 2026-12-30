// Bitwarden's ReceiveMessage type 5 asks clients to fetch the vault again.
// No cipher contents, entry identifiers, email addresses or bearer tokens.
const encoder = new TextEncoder()
const separator = '\x1e'
const binaryPing = new Uint8Array([2, 0x91, 6])
const jsonPing = '{"type":6}' + separator

// Only the fixed SignalR MessagePack invocation format used here is supported.
// The payload contains a UUID and ISO timestamp; no untrusted strings.
export function invalidate(protocol, userId, revision) {
  const payload = { UserId: userId, RevisionDate: revision }
  if (protocol === 'json')
    return (
      JSON.stringify({
        type: 1,
        target: 'ReceiveMessage',
        arguments: [{ ContextId: null, Type: 5, Payload: payload }],
      }) + separator
    )
  function text(value) {
    const bytes = encoder.encode(value)
    return [...(bytes.length < 32 ? [0xa0 + bytes.length] : [0xd9, bytes.length]), ...bytes]
  }
  // [Invocation, headers, id, target, arguments, streamIds]
  const body = [
    0x96,
    1,
    0x80,
    0xc0,
    ...text('ReceiveMessage'),
    0x91,
    0x83,
    ...text('ContextId'),
    0xc0,
    ...text('Type'),
    5,
    ...text('Payload'),
    0x82,
    ...text('UserId'),
    ...text(userId),
    ...text('RevisionDate'),
    ...text(revision),
    0x90,
  ]
  const size = body.length
  return new Uint8Array([...(size < 128 ? [size] : [(size & 127) | 128, size >> 7]), ...body])
}

export class VaultEvents {
  constructor(state, env) {
    this.state = state
    this.db = env.DB
  }
  async schedule(time) {
    const storage = this.state.storage
    const existing = await storage.getAlarm()
    if (existing === null || existing > time) await storage.setAlarm(time)
  }
  async fetch(req) {
    if (req.method === 'POST') {
      // Coalesce bursts such as a vault import. The alarm rechecks every session.
      if (this.state.getWebSockets().length) {
        await this.state.storage.put('dirty', true)
        await this.schedule(Date.now() + 750)
      }
      return new Response(null, { status: 204 })
    }
    if (this.state.getWebSockets().length >= 20) return new Response(null, { status: 429 })
    const { 0: client, 1: server } = new WebSocketPair()
    await this.attach(server, req)
    return new Response(null, { status: 101, webSocket: client })
  }
  async attach(socket, req) {
    this.state.acceptWebSocket(socket)
    const deadline = Math.min(Date.now() + 15000, Number(req.headers.get('expires')))
    socket.serializeAttachment({
      access: req.headers.get('access'),
      expires: Number(req.headers.get('expires')),
      deadline,
    })
    await this.schedule(deadline)
  }
  webSocketMessage(socket, message) {
    const data = socket.deserializeAttachment()
    const binary = typeof message !== 'string'
    if (data.deadline <= Date.now() || (binary ? message.byteLength : message.length) > 512)
      return socket.close(1008, 'Expired or invalid')
    if (!data.protocol) {
      try {
        const raw = binary ? new TextDecoder().decode(message) : message
        const { protocol, version } = JSON.parse(raw.split(separator)[0])
        if (!['messagepack', 'json'].includes(protocol) || version !== 1) throw Error()
        socket.serializeAttachment({ ...data, protocol, deadline: data.expires })
        socket.send(protocol === 'messagepack' ? encoder.encode('{}' + separator) : '{}' + separator)
        return
      } catch {
        return socket.close(1002, 'Invalid handshake')
      }
    }
    if (message === jsonPing) return socket.send(jsonPing)
    const frame = binary && new Uint8Array(message)
    if (frame.length === 3 && binaryPing.every((byte, i) => byte === frame[i])) return socket.send(binaryPing)
    socket.close(1003, 'Unsupported message')
  }
  async alarm() {
    const storage = this.state.storage
    const dirty = await storage.get('dirty')
    if (dirty) await storage.delete('dirty')
    let next = Infinity
    for (const socket of this.state.getWebSockets()) {
      try {
        const { access, protocol, deadline } = socket.deserializeAttachment()
        if (deadline <= Date.now()) {
          socket.close(1008, 'Expired')
          continue
        }
        if (dirty && protocol) {
          const user = await this.db
            .prepare(
              'SELECT owner.id, owner.updated FROM owner JOIN sessions ON expires>? JOIN session_channels c ON c.access=sessions.access WHERE c.channel=?',
            )
            .bind(Math.floor(Date.now() / 1000), access)
            .first()
          if (!user || deadline <= Date.now()) {
            socket.close(1008, 'Expired')
            continue
          }
          socket.send(invalidate(protocol, user.id, user.updated))
        }
        next = Math.min(next, deadline)
      } catch {
        try {
          socket.close(1011, 'Sync manually')
        } catch {}
      }
    }
    if (Number.isFinite(next)) await this.schedule(next)
  }
  webSocketClose(socket, code) {
    socket.close(code === 1000 ? 1000 : 1001)
  }
  webSocketError(socket) {
    socket.close(1011, 'Sync manually')
  }
}
