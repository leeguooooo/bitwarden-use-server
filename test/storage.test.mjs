import test from 'node:test'
import { identity } from '../ui/crypto.js'
import assert from 'node:assert/strict'
import { fixture } from './local.mjs'
import { Vault } from '../ui/client.js'
import { createBackup, previewBackup, restoreBackup } from '../ui/backup.js'
async function setup(t) {
  const { env, server, db } = fixture()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const v = new Vault('http://127.0.0.1:' + server.address().port)
  t.after(async () => {
    await v.lock()
    server.close()
    db.close()
  })
  const pass = crypto.randomUUID(),
    email = 'test@example.org'
  await v.setup(email, pass, env.SETUP)
  await v.unlock(email, pass)
  return { v, db, email, pass }
}
const sample = { name: 'Document', type: 2, secureNote: { type: 0 } }
const source = new File(['test file content'], 'report.txt')
test('encrypted folders, deletion without losing entries, stale edits rejected', async (t) => {
  const { v, db } = await setup(t)
  const s = v.storage()
  const folder = await s.createFolder('team/project')
  assert.deepEqual(await s.folders(), [folder])
  assert.ok(!JSON.stringify(db.prepare('select * from folders').all()).includes('project'))
  const renamed = await s.renameFolder(folder, 'new name')
  await assert.rejects(s.removeFolder(folder))
  const result = await v.save({ ...sample, folderId: folder.id })
  assert.equal(result.folderId, folder.id)
  const [old] = await v.list()
  const sync = await v.request('/api/sync')
  assert.equal(sync.folders[0].id, folder.id)
  assert.notEqual(sync.folders[0].name, 'new name')
  await s.removeFolder(renamed)
  const [current] = await v.list()
  assert.equal(current.folderId, null)
  assert.notEqual(old.revisionDate, current.revisionDate)
  await assert.rejects(v.save(old))
  await assert.rejects(v.save({ ...sample, folderId: folder.id }))
  await assert.rejects(v.request('/api/folders', 'POST', { name: 'plaintext' }))
  await v.lock()
  await assert.rejects(s.folders())
})
test('attachment ciphertext, parent isolation, stale writes, ticket scope and deletion', async (t) => {
  const { v, db, email, pass } = await setup(t)
  const s = v.storage()
  await v.save(sample)
  const [old] = await v.list()
  await assert.rejects(s.upload(old, { size: 1048577 }), /1 MiB/)
  await s.upload(old, source)
  await assert.rejects(s.upload(old, source))
  await assert.rejects(v.remove(old))
  const [current] = await v.list()
  const [file] = current.attachments
  assert.equal(file.fileName, source.name)
  assert.doesNotMatch(JSON.stringify(db.prepare('select * from files').all()), /report.txt|test file content/)
  assert.equal(new TextDecoder().decode(await s.download(current, file)), await source.text())
  const other = await v.save({ ...sample, name: 'other' })
  await assert.rejects(s.download(other, file))
  await assert.rejects(s.removeAttachment(other, file))
  const base = '/api/ciphers/' + old.id + '/attachment/'
  const metadata = await v.request(base + file.id)
  const bytes = await fetch(metadata.url)
  assert.equal(bytes.status, 200)
  const encrypted = new Uint8Array(await bytes.arrayBuffer())
  assert.equal(encrypted.length, Number(file.size))
  assert.equal((await fetch(metadata.url)).status, 404)
  await s.removeAttachment(current, file)
  await assert.rejects(s.download(current, file))
  const reservation = await v.request(base + 'v2', 'POST', {
    fileName: metadata.fileName,
    key: metadata.key,
    fileSize: encrypted.length,
  })
  assert.equal(reservation.fileUploadType, 0)
  const raw = await v.request('/api/ciphers/' + old.id)
  assert.equal(raw.attachments.length, 0)
  const login = await v.request(
    '/identity/connect/token',
    'POST',
    new URLSearchParams({
      grant_type: 'password',
      username: email,
      password: (await identity(email, pass)).hash,
      deviceIdentifier: crypto.randomUUID(),
    }),
  )
  const form = new FormData()
  form.append('data', new Blob([encrypted]), 'encrypted')
  const send = () =>
    fetch(v.origin + base + reservation.attachmentId, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + login.access_token },
      body: form,
    })
  assert.equal((await send()).status, 200)
  assert.equal((await send()).status, 409)
  const stored = (await v.list()).find((i) => i.id === old.id)
  assert.equal(new TextDecoder().decode(await s.download(stored, stored.attachments[0])), await source.text())
  const ticket = await v.request(base + reservation.attachmentId)
  db.exec('UPDATE file_tickets SET expires=0')
  assert.equal((await fetch(ticket.url)).status, 404)
  db.exec("UPDATE files SET data=substr(data,1,length(data)-8)||'AAAAAAA='")
  await assert.rejects(s.download(stored, stored.attachments[0]))
  await v.remove((await v.list()).find((i) => i.id === old.id))
  assert.equal(db.prepare('select count(*) n from files').get().n, 0)
})
test('cross-account restore preserves encrypted names and contents, duplicate restore skips', async (t) => {
  const { v } = await setup(t),
    { v: target } = await setup(t)
  const folder = await v.storage().createFolder('中文/工作室')
  const item = await v.save({ ...sample, folderId: folder.id })
  await v.storage().upload(item, source)
  await v.storage().upload((await v.list())[0], new File([], 'empty'))
  const password = crypto.randomUUID()
  const backup = await createBackup(await v.list(), password, v)
  assert.doesNotMatch(backup, /工作室|report.txt|test file content/)
  const plan = await previewBackup(backup, password, [], target)
  assert.equal(await restoreBackup(target, plan), 1)
  const [restored] = await target.list()
  assert.equal((await target.storage().folders())[0].name, '中文/工作室')
  assert.equal(restored.attachments.length, 2)
  const file = restored.attachments.find((f) => f.fileName === 'report.txt')
  assert.equal(new TextDecoder().decode(await target.storage().download(restored, file)), await source.text())
  assert.equal((await previewBackup(backup, password, await target.list(), target)).duplicates, 1)
})

test('attachment metadata edits require a full versioned set and roll back with the parent', async (t) => {
  const { v, db } = await setup(t)
  const s = v.storage()
  const item = await v.save(sample)
  await s.upload(item, source)
  await s.upload((await v.list())[0], new File(['second'], 'second.txt'))
  const path = '/api/ciphers/' + item.id
  const raw = await v.request(path)
  const [a, b] = raw.attachments
  const edit = (changes) => v.request(path, 'PUT', {
    ...raw, lastKnownRevisionDate: raw.revisionDate, ...changes,
  })
  const set = { [a.id]: a, [b.id]: b }
  const before = () => db.prepare('SELECT id,name,wrapped FROM files ORDER BY id').all()
  const initial = before()
  for (const changes of [
    { key: a.key },
    { attachments2: { [a.id]: a } },
    { attachments2: { [a.id]: a, [crypto.randomUUID()]: b } },
    { attachments2: { ...set, [b.id]: { ...b, fileName: 'plain' } } },
    { attachments2: { ...set, [b.id]: { ...b, key: a.fileName } } },
    { attachments2: set, lastKnownRevisionDate: null },
    { attachments2: set, lastKnownRevisionDate: item.revisionDate },
    { attachments2: { [a.id]: b, [b.id]: a }, folderId: crypto.randomUUID() },
  ]) {
    await assert.rejects(edit(changes))
    assert.deepEqual(before(), initial)
    assert.equal((await v.request(path)).revisionDate, raw.revisionDate)
  }
  db.exec("CREATE TRIGGER reject_edit BEFORE UPDATE ON entries BEGIN SELECT RAISE(ABORT,'rollback'); END")
  await assert.rejects(edit({ attachments2: { [a.id]: b, [b.id]: a } }))
  db.exec('DROP TRIGGER reject_edit')
  assert.deepEqual(before(), initial)
  const saved = await edit({ attachments2: set, favorite: true })
  assert.notEqual(saved.revisionDate, raw.revisionDate)
  await assert.rejects(edit({ attachments2: set }))
  const [current] = await v.list()
  assert.equal(current.favorite, true)
  for (const f of current.attachments) {
    const expected = f.fileName === source.name ? await source.text() : 'second'
    assert.equal(new TextDecoder().decode(await s.download(current, f)), expected)
  }
})

test('staged files are opaque and hidden, and a failed second upload creates no parent',async t=>{
  const {v,db}=await setup(t)
  const request=v.request.bind(v)
  let checked=false
  v.request=async(path,method,...rest)=>{
    if (method==='PUT' && path.endsWith('/1')) {
      const rows=db.prepare('select * from file_stages').all()
      assert.equal(rows.length,1)
      assert.doesNotMatch(JSON.stringify(rows),/report.txt|test file content|Document/)
      assert.equal(db.prepare('select count(*) n from files').get().n,0)
      assert.deepEqual(await v.list(),[])
      checked=true
      throw Error('interrupted')
    }
    return request(path,method,...rest)
  }
  await assert.rejects(v.saveWithFiles(sample,[source,new File([],'empty')]),/interrupted/)
  assert.ok(checked)
  assert.equal(db.prepare('select count(*) n from file_stages').get().n,0)
  assert.deepEqual(await v.list(),[])
})

test('a silently skipped file rolls back the entire set and its parent',async t=>{
  const {v,db}=await setup(t)
  db.exec(`CREATE TRIGGER omit_later BEFORE INSERT ON files
    WHEN EXISTS(SELECT 1 FROM files WHERE entry_id=NEW.entry_id)
    BEGIN SELECT RAISE(IGNORE); END`)
  await assert.rejects(v.saveWithFiles(sample,[source,new File([],'empty')]))
  for (const table of ['entries','files','file_stages'])
    assert.equal(db.prepare('select count(*) n from '+table).get().n,0)
})

test('a lost commit reply is not retried and a new preview recognizes identical files',async t=>{
  const {v}=await setup(t),{v:target,db}=await setup(t)
  const password=crypto.randomUUID()
  await v.saveWithFiles(sample,[source,source,new File([],'empty')])
  const data=await createBackup(await v.list(),password,v)
  const plan=await previewBackup(data,password,[],target)
  const request=target.request.bind(target)
  let commits=0
  target.request=async(path,method,...rest)=>{
    const result=await request(path,method,...rest)
    if (method==='POST' && path.startsWith('/v1/attachment-sets/')) {
      commits++
      throw Error('response lost')
    }
    return result
  }
  await assert.rejects(restoreBackup(target,plan),/完整核验/)
  const all=await target.list()
  assert.equal(all.length,1)
  assert.equal(all[0].attachments.length,3)
  const next=await previewBackup(data,password,all,target)
  assert.equal(next.duplicates,1)
  assert.equal(await restoreBackup(target,next),0)
  assert.equal(commits,1)
  assert.equal(db.prepare('select count(*) n from file_stages').get().n,0)
})

test('stage commit requires the original session, order, completeness, lifetime and a live folder',async t=>{
  const {v,db,email,pass}=await setup(t)
  const second=new Vault(v.origin)
  await second.unlock(email,pass)
  t.after(async()=>second.lock().catch(()=>{}))
  const folder=await v.storage().createFolder('test')
  const request=v.request.bind(v)
  let checked=false
  v.request=async(path,method,data,...rest)=>{
    if (method==='POST' && path.startsWith('/v1/attachment-sets/')) {
      await assert.rejects(second.request(path,method,data),e=>e.httpStatus===409)
      await second.request(path,'DELETE')
      for(const files of [data.files.slice(1),[...data.files].reverse(),[data.files[0],data.files[0]]])
        await assert.rejects(request(path,method,{...data,files}),e=>[409,422].includes(e.httpStatus))
      await assert.rejects(request(path,method,{...data,item:{...data.item,folderId:crypto.randomUUID()}}),e=>e.httpStatus===409)
      assert.equal(db.prepare('select count(*) n from file_stages').get().n,2)
      db.exec('update file_stages set expires=unixepoch() where position=1')
      checked=true
    }
    return request(path,method,data,...rest)
  }
  await assert.rejects(v.saveWithFiles({...sample,folderId:folder.id},[source,source]),e=>e.httpStatus===409)
  assert.ok(checked)
  assert.deepEqual(await v.list(),[])
  assert.equal(db.prepare('select count(*) n from file_stages').get().n,0)
})

test('session refresh retires staged ciphertext without blocking access changes',async t=>{
  const {v,db}=await setup(t)
  const request=v.request.bind(v)
  let stage=false
  v.request=async(path,method,data,...rest)=>{
    const response=await request(path,method,data,...rest)
    if (method==='PUT' && path.endsWith('/0')) {
      assert.equal(db.prepare('select count(*) n from file_stages').get().n,1)
      db.exec("update sessions set access='renewed'")
      assert.equal(db.prepare('select count(*) n from file_stages').get().n,0)
      stage=true
    }
    return response
  }
  await assert.rejects(v.saveWithFiles(sample,[source]))
  assert.ok(stage)
  assert.equal(db.prepare('select count(*) n from entries').get().n,0)
})

test('an older server cannot leave folders or the text-only prefix of a mixed restore',async t=>{
  const {v}=await setup(t),{v:target,db}=await setup(t)
  const folder=await v.storage().createFolder('Synthetic folder')
  await v.save({...sample,name:'First',folderId:folder.id})
  await v.saveWithFiles({...sample,folderId:folder.id},[source])
  const password=crypto.randomUUID()
  const backup=await createBackup(await v.list(),password,v)
  const plan=await previewBackup(backup,password,[],target)
  const request=target.request.bind(target)
  target.request=(path,...args)=>{
    if(path==='/v1/attachment-sets') throw Error('legacy API')
    return request(path,...args)
  }
  await assert.rejects(restoreBackup(target,plan),/升级服务端/)
  for (const table of ['entries','folders','files','file_stages'])
    assert.equal(db.prepare('select count(*) n from '+table).get().n,0)
})

test('restore previews are tied to the target and its active unlock',async t=>{
  const {v,pass,email}=await setup(t),{v:other}=await setup(t)
  const password=crypto.randomUUID()
  const backup=await createBackup([sample],password)
  const preview=()=>previewBackup(backup,password,[],v)
  await assert.rejects(restoreBackup(other,await preview()),/重新预览/)
  const stale=await preview()
  await v.lock()
  await v.unlock(email,pass)
  await assert.rejects(restoreBackup(v,stale),/重新预览/)
  assert.deepEqual(await v.list(),[])
  assert.deepEqual(await other.list(),[])
})

test('locking during upload discards pending files and prevents a commit',async t=>{
  const {v,db}=await setup(t)
  const request=v.request.bind(v)
  let locked=false
  v.request=async(path,method,...rest)=>{
    const response=await request(path,method,...rest)
    if (method==='PUT' && path.endsWith('/0')) {
      assert.equal(db.prepare('select count(*) n from file_stages').get().n,1)
      await v.lock()
      locked=true
    }
    return response
  }
  await assert.rejects(v.saveWithFiles(sample,[source]))
  assert.ok(locked)
  for (const table of ['entries','files','file_stages'])
    assert.equal(db.prepare('select count(*) n from '+table).get().n,0)
})

test('previews and read-back skip unrelated target files even when larger than the backup limit',async t=>{
  const {v}=await setup(t)
  const password=crypto.randomUUID()
  const data=await createBackup([sample],password)
  const unrelated={...sample,name:'Not in source',attachments:Array.from({length:32},(_,i)=>({fileName:i+'.bin'}))}
  const list=v.list.bind(v)
  v.list=async()=>[unrelated,...await list()]
  let downloads=0
  v.storage=()=>({download:async()=>{downloads++; throw Error('unrelated file')}})
  const plan=await previewBackup(data,password,await v.list(),v)
  assert.equal(await restoreBackup(v,plan),1)
  assert.equal(downloads,0)
})

test('leading dots and whitespace are cleaned once, then export and restore agree',async t=>{
  const {v}=await setup(t),{v:target}=await setup(t)
  const password=crypto.randomUUID()
  await v.saveWithFiles(sample,[new File(['sample'],'. . report.txt')])
  const all=await v.list()
  assert.equal(all[0].attachments[0].fileName,'report.txt')
  const data=await createBackup(all,password,v)
  const plan=await previewBackup(data,password,[],target)
  assert.equal(await restoreBackup(target,plan),1)
  assert.equal((await target.list())[0].attachments[0].fileName,'report.txt')
})

test('v1 backup with more than 256 small attachments restores without splitting the item',async t=>{
  const {v}=await setup(t)
  const password=crypto.randomUUID()
  const attachments=Array.from({length:257},(_,i)=>({fileName:'empty-'+i+'.txt'}))
  const backup=await createBackup([{...sample,attachments}],password,{storage:()=>({download:async()=>new Uint8Array()})})
  const plan=await previewBackup(backup,password,[],v)
  assert.equal(await restoreBackup(v,plan),1)
  const list=await v.list()
  assert.equal(list.length,1)
  assert.equal(list[0].attachments.length,257)
  assert.equal(new Set(list[0].attachments.map(file=>file.fileName)).size,257)
})

test('the list and single-item read each observe one metadata snapshot across concurrent writes',async t=>{
  const {db,v}=await setup(t)
  const {list,entries}=await import('../worker/entries.js')
  const created=await v.saveWithFiles(sample,[source,source])
  const readOnce=async(single)=>{
    let queries=0
    const read=(sql,...params)=>{
      const fetch=()=>{
        queries++
        const results=db.prepare(sql).all(...params)
        if (queries===1) db.exec('DELETE FROM files')
        return results
      }
      return {all:()=>({results:fetch()}),first:()=>fetch()[0]}
    }
    const row=single ? await entries({read},{},'GET',created.id) : (await list({read}))[0]
    assert.equal(queries,1)
    assert.equal(row.revisionDate,created.revisionDate)
    assert.equal(row.attachments.length,2)
    assert.ok(row.attachments.every(file=>!Object.hasOwn(file,'data')))
  }
  for (const single of [false,true]) {
    db.exec('BEGIN')
    try {await readOnce(single)} finally {db.exec('ROLLBACK')}
  }
})
