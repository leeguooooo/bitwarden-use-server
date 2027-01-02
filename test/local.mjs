import { DatabaseSync } from 'node:sqlite'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import worker from '../worker/index.js'
export function fixture() {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'))
  function prepare(sql, ...args) {
    const stmt = db.prepare(sql)
    return {
      bind: (...params) => prepare(sql, ...params),
      first: () => stmt.get(...args) || null,
      run: () => ({ meta: stmt.run(...args) }),
      all: () => ({ results: stmt.all(...args) }),
    }
  }
  const env = {
    PEPPER: randomBytes(32).toString('hex'),
    SETUP: randomBytes(24).toString('hex'),
    DB: {
      prepare,
      batch(statements) {
        db.exec('BEGIN')
        try {
          const results = statements.map((stmt) => stmt.run())
          db.exec('COMMIT')
          return results
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
    },
  }
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0]
    if (!/^\/(api|identity|v1)\//.test(path)) {
      const file = path === '/' ? '/index.html' : path === '/share' ? '/share.html' : path === '/team' ? '/team.html' : path
      if (!/^\/[a-z0-9-]+\.(js|html|css|svg)$/.test(file)) {
        res.writeHead(404)
        res.end()
        return
      }
      try {
        const data = readFileSync(new URL('../ui' + file, import.meta.url))
        res.setHeader(
          'Content-Type',
          { js: 'text/javascript', html: 'text/html', css: 'text/css', svg: 'image/svg+xml' }[
            file.split('.')[1]
          ],
        )
        res.end(data)
      } catch {
        res.writeHead(404)
        res.end()
      }
      return
    }
    // Interop also mounts this handler on an ephemeral loopback TLS listener.
    // Issue download tickets for that listener, never for a supplied Host header.
    const scheme = req.socket.encrypted ? 'https' : 'http'
    const request = new Request(scheme + '://127.0.0.1:' + req.socket.localPort + req.url, {
      method: req.method,
      headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method) ? null : req,
      duplex: 'half',
    })
    const reply = await worker.fetch(request, env)
    if (process.env.TRACE) console.error(req.method, path, reply.status)
    res.writeHead(reply.status, Object.fromEntries(reply.headers))
    res.end(Buffer.from(await reply.arrayBuffer()))
  })
  return { db, env, server }
}
if (import.meta.main) {
  const { server, env, db } = fixture()
  if (process.env.KEYTOMO_RECOVERY_PREVIEW==='1') {
    env.KEYTOMO_RECOVERY_PREVIEW='1'
    if (process.env.KEYTOMO_RECOVERY_INBOX) {
      const {localInbox} = await import('../scripts/recovery-inbox.mjs')
      // This is a disposable single-owner fixture. Never follow a replacement
      // owner or forward records from a new registration to the old inbox.
      server.prependListener('request',()=>{
        if (env.RECOVERY_ALERTS_OWNER_ID) return
        const id=db.prepare('SELECT id FROM owner').get()?.id
        if (!id) return
        env.RECOVERY_ALERTS_OWNER_ID=id
        try { env.RECOVERY_ALERTS=localInbox(process.env.KEYTOMO_RECOVERY_INBOX,id) }
        catch { console.error('Local recovery inbox unavailable') }
      })
      const timer=setInterval(()=>worker.scheduled({},env).catch(()=>{}),30000)
      timer.unref()
      server.on('close',()=>clearInterval(timer))
    }
  }
  server.listen(0, '127.0.0.1', () => {
    const origin = 'http://127.0.0.1:' + server.address().port
    // The CLI and extension fixtures parse the first line as a server origin.
    console.log('Temporary test vault:', origin, 'setup:', env.SETUP)
    console.log('Browser setup:', origin + '/#setup')
  })
}
