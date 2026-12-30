// Separate process for a local drill. Never open a TCP port or read the vault.
// The operating-system user and private directory form the trust boundary.
import { createHash } from 'node:crypto'
import { createConnection } from 'node:net'
import { createServer, request } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { chmodSync, closeSync, lstatSync, mkdtempSync, openSync, realpathSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'

const labels = {
  enabled: ['Recovery enabled','已开通恢复','復旧を有効化'],
  replaced: ['Recovery file replaced','已换发恢复文件','復旧ファイルを再発行'],
  revoked: ['Recovery file revoked','已撤销恢复文件','復旧ファイルを失効'],
  authorized: ['Recovery authorized','已批准恢复','復旧を承認'],
  recovered: ['Vault recovered','原库恢复完成','保管庫を復旧'],
  invalidated: ['Recovery file invalidated','恢复文件已失效','復旧ファイルが無効になりました'],
}
const language = String(process.env.KEYTOMO_LANG || process.env.LANG || 'en').slice(0,2)
const index = language==='zh' ? 1 : language==='ja' ? 2 : 0
const text = (...variants)=>variants[index]

function requireValue(ok) {
  if (!ok) throw Error('Invalid local notice configuration')
}
function privateDir(path) {
  requireValue(process.platform!=='win32' && typeof path==='string' &&
    /^\/(?:private\/)?tmp\/keytomo-inbox-[A-Za-z0-9]{6}$/.test(path))
  const dir=lstatSync(path)
  requireValue(dir.isDirectory() && dir.uid===process.getuid() && (dir.mode&0o777)===0o700)
  return {dev:dir.dev,ino:dir.ino}
}
function valid(event) {
  return event && Object.keys(event).length===3 && typeof event.id==='string' &&
    /^[0-9a-f]{32}$/.test(event.id) && typeof event.kind==='string' &&
    Object.hasOwn(labels,event.kind) && Number.isSafeInteger(event.at) &&
    event.at>=0 && event.at<=253402300799999
}
function render(event) {
  return new Date(event.at).toISOString()+' · '+labels[event.kind][index]
}

// Service-binding adapter for the Node loopback fixture only. The path is
// selected by the operator, never an account, request or recovery file.
export function localInbox(path,ownerId) {
  requireValue(typeof ownerId==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ownerId))
  // Never transmit the account ID. A dedicated local inbox can only be
  // attached to one synthetic vault, even after the sender restarts.
  const scope=createHash('sha256').update('kt-inbox-v1\0'+path+'\0'+ownerId).digest('hex')
  const expected=privateDir(path)
  const socketPath=join(path,'events.sock')
  return {fetch:async (url,init)=>{
    requireValue(url==='https://recovery-notices.invalid/v1/events' && init.method==='POST')
    const actual=privateDir(path)
    requireValue(actual.dev===expected.dev && actual.ino===expected.ino)
    const socket=lstatSync(socketPath)
    requireValue(socket.isSocket() && socket.uid===process.getuid() && (socket.mode&0o077)===0)
    const event=JSON.parse(init.body)
    requireValue(valid(event) && event.id===init.headers['idempotency-key'])
    return new Promise((resolve,reject)=>{
      const req=request({socketPath,method:'POST',path:'/v1/events',agent:false,signal:init.signal,
        headers:{'content-type':'application/json','idempotency-key':event.id,'x-inbox-scope':scope}},res=>{
        res.resume()
        if (res.statusCode!==204 || res.headers['x-keytomo-event']!==event.id) return reject(Error())
        resolve(new Response(null,{status:204,headers:{'x-keytomo-event':event.id}}))
      })
      req.once('error',reject)
      req.end(JSON.stringify(event))
    })
  }}
}

async function removeStaleSocket(path) {
  const old=lstatSync(path,{throwIfNoEntry:false})
  if (!old) return
  requireValue(old.isSocket() && old.uid===process.getuid() && (old.mode&0o077)===0)
  const probe=createConnection(path)
  probe.setTimeout(2000,()=>probe.destroy(Error()))
  try {
    await once(probe,'connect')
    throw Error('Busy')
  } catch (error) {
    if (error.code!=='ECONNREFUSED') throw error
  } finally { probe.destroy() }
  const current=lstatSync(path)
  requireValue(old.ino===current.ino && old.dev===current.dev && current.isSocket())
  unlinkSync(path)
}

async function run() {
  requireValue(process.env.KEYTOMO_RECOVERY_PREVIEW==='1' && process.platform!=='win32')
  process.umask(0o077)
  const args=process.argv.slice(2)
  requireValue(!args.length || (args.length===2 && args[0]==='--resume'))
  const path=args.length ? args[1] : realpathSync(mkdtempSync('/tmp/keytomo-inbox-'))
  privateDir(path)
  const file=join(path,'history.sqlite'), socket=join(path,'events.sock')
  if (!args.length) closeSync(openSync(file,'wx',0o600))
  const stat=lstatSync(file)
  requireValue(stat.isFile() && stat.uid===process.getuid() && stat.nlink===1 && (stat.mode&0o777)===0o600)
  const db=new DatabaseSync(file)
  db.exec('CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL)')
  db.exec('CREATE TABLE IF NOT EXISTS binding(singleton INTEGER PRIMARY KEY CHECK(singleton=1), scope TEXT NOT NULL)')
  const listener=createServer(async (req,res)=>{
    try {
      requireValue(req.method==='POST' && req.url==='/v1/events' && req.headers['content-type']==='application/json')
      let size=0
      const chunks=[]
      for await (const bytes of req) {
        size+=bytes.length
        requireValue(size<=256)
        chunks.push(bytes)
      }
      const event=JSON.parse(Buffer.concat(chunks).toString())
      requireValue(valid(event) && req.headers['idempotency-key']===event.id)
      const scope=req.headers['x-inbox-scope']
      requireValue(typeof scope==='string' && /^[a-f0-9]{64}$/.test(scope))
      db.prepare('INSERT OR IGNORE INTO binding SELECT 1,? WHERE NOT EXISTS(SELECT 1 FROM receipts)').run(scope)
      requireValue(db.prepare('SELECT scope FROM binding WHERE singleton=1').get()?.scope===scope)
      const added=db.prepare('INSERT OR IGNORE INTO receipts VALUES (?,?,?)').run(event.id,event.kind,event.at)
      if (added.changes) console.log(render(event))
      else {
        const old=db.prepare('SELECT kind,at FROM receipts WHERE id=?').get(event.id)
        requireValue(old?.kind===event.kind && old.at===event.at)
      }
      res.writeHead(204,{'x-keytomo-event':event.id})
    } catch { res.writeHead(400) }
    res.end()
  })
  // Serialize starts. Never unlink a live socket or a path swapped after
  // the probe. The bind itself is still exclusive.
  db.exec('BEGIN IMMEDIATE')
  try {
    await removeStaleSocket(socket)
    listener.listen(socket)
    await once(listener,'listening')
    chmodSync(socket,0o600)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    if (listener.listening) listener.close()
    db.close()
    throw error
  }
  console.log('KEYTOMO_RECOVERY_INBOX='+path)
  console.log(text('Local recovery inbox · UTC','本机恢复通知 · UTC','ローカル復旧通知 · UTC'))
  const history=db.prepare('SELECT id,kind,at FROM receipts ORDER BY rowid DESC LIMIT 50').all()
  for (const event of history.reverse()) if (valid(event)) console.log(render(event))
  const close=()=>listener.close(()=>{db.close()})
  process.once('SIGINT',close)
  process.once('SIGTERM',close)
}
if (import.meta.main) {
  run().catch(()=>{
    console.error(text('Could not open the private test inbox.','无法打开本机演练收件箱。','テスト用の受信箱を開けません。'))
    process.exitCode=1
  })
}
