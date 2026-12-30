import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fixture } from './local.mjs'
import { digest } from '../worker/auth.js'
import { ownerTeam, memberTeam } from '../worker/teams.js'
import { seal } from '../ui/crypto.js'

const status = (code) => (error) => error === code
const groups = '/v1/team/groups'
const resources = '/v1/team/resources'
const members = '/v1/team/members'
const boxes = (ids) => ids.map((memberId) => ({ memberId, ciphertext: randomBytes(48).toString('base64url') }))
const revision = () => randomUUID()

async function setup(t) {
  const { db, env } = fixture()
  t.after(() => db.close())
  const user = { id: randomUUID(), stamp: randomUUID() }
  const access = await digest(randomUUID())
  db.prepare('INSERT INTO owner VALUES(1,?,?,?,?,?,?,?,?,NULL)').run(
    user.id, 'demo@example.invalid', 'x', 'x', 'x', 'x', user.stamp, new Date().toISOString(),
  )
  db.prepare("INSERT INTO sessions VALUES (?, ?, unixepoch('now')+3600)").run(access, randomUUID())
  const sql = (text, ...args) => env.DB.prepare(text).bind(...args)
  sql.authorized = (text, ...args) => sql(text +
    " AND EXISTS (SELECT 1 FROM owner o JOIN sessions s ON s.access=? WHERE o.id=? AND o.stamp=? AND s.expires>unixepoch('now'))",
    ...args, access, user.id, user.stamp)
  sql.read = (text, ...args) => sql.authorized('SELECT * FROM (' + text + ') WHERE 1', ...args)
  sql.batch = (statements) => {
    assert.ok(statements.length <= 50)
    return env.DB.batch(statements)
  }
  const owner = (...args) => ownerTeam(sql, user, ...args)
  const overview = () => owner('GET', '/v1/team')
  const wrapped = await seal(randomBytes(64), randomBytes(50))
  const credentials = new Map()
  async function invite(sponsorId = null) {
    const token = randomBytes(32).toString('hex')
    const id = randomUUID()
    await owner('POST', members, {
      id, kind: sponsorId ? 'guest' : 'employee',
      sponsorId, expiresAt: sponsorId ? Date.now() + 60000 : null, tokenHash: await digest(token), wrapped,
    })
    credentials.set(id, token)
    return id
  }
  const list = (member) => memberTeam(sql, credentials.get(member), 'GET', '/v1/member')
  async function add(...ids) {
    const r = { id: randomUUID(), vaultId: 'demo', environment: 'test', version: revision(),
      ownerWrapped: wrapped, envelopes: boxes(ids) }
    await owner('POST', resources, r)
    return r
  }
  const update = (r, directIds, readers) => ({
    previousVersion: r.version, directIds,
    resource: { ...r, version: revision(), envelopes: boxes(readers) },
  })
  const group = (memberIds, updates, resourceIds = updates.map((u) => u.resource.id)) => ({
    id: randomUUID(), version: revision(), wrapped, memberIds, resourceIds, updates,
  })
  const create = (g) => owner('POST', groups, g)
  const change = (g, next) => owner('PUT', groups + '/' + g.id, { ...next, id: g.id }, g.version)
  const remove = (g, updates) => owner('DELETE', groups + '/' + g.id, { updates }, g.version)
  const detail = (r) => owner('GET', resources + '/' + r.id)
  const put = (u) => owner('PUT', resources + '/' + u.resource.id,
    { ...u.resource, directIds: u.directIds }, u.previousVersion)
  return { db, sql, owner, overview, invite, list, add, update, group, create, change, remove, detail, put }
}

test('overlapping groups preserve direct readers and retain the original response shape after unlink', async (t) => {
  const { db, owner, overview, invite, list, add, update, group, create, change, remove, detail, put } = await setup(t)
  const a = await invite(), b = await invite(), c = await invite(), d = await invite()
  const first = await add(a)
  const u1 = update(first, [a], [a,b])
  const g1 = group([a,b], [u1])
  await create(g1)
  assert.deepEqual((await detail(first)).directIds, [a])
  const u2 = update(u1.resource, [a], [a,b,c])
  const g2 = group([b,c], [u2])
  await create(g2)
  db.exec(readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'))
  const state = await overview()
  assert.equal(state.groups.length, 2)
  assert.deepEqual(state.resources[0].memberIds, [a,b,c])
  assert.deepEqual(state.resources[0].directIds, [a])
  assert.equal(state.changeCount, 7)
  assert.equal((await list(c)).resources.length, 1)
  assert.equal((await list(d)).resources.length, 0)
  assert.equal((await list(b)).resources[0].directIds, undefined)
  await assert.rejects(owner('DELETE', resources + '/' + first.id, null, u2.resource.version), status(409))
  await assert.rejects(owner('PUT', resources + '/' + first.id, update(u2.resource, [], []).resource, u2.resource.version), status(409))
  await assert.rejects(put(update(u2.resource, [d], [d])), status(409))
  const u3 = update(u2.resource, [a,d], [a,b,c,d])
  await put(u3)
  const u4 = update(u3.resource, [a,d], [a,b,c,d])
  const changed = group([d], [u4])
  await change(g1, changed)
  await assert.rejects(remove(g1, [u4]), status(409))
  const u5 = update(u4.resource, [a,d], [a,d])
  await remove(g2, [u5])
  assert.equal((await list(b)).resources.length, 0)
  const u6 = update(u5.resource, [a,d], [a,d])
  await remove({ ...changed, id: g1.id }, [u6])
  assert.ok(!Object.hasOwn(await detail(first), 'directIds'))
  assert.ok(!Object.hasOwn((await overview()).resources[0], 'directIds'))
  assert.deepEqual((await detail(first)).memberIds, [a,d])
  await owner('DELETE', resources + '/' + first.id, null, u6.resource.version)
  assert.deepEqual((await overview()).resources, [])
})

test('incomplete coverage, forged extra readers, changed direct readers, stale versions and invalid scopes are rejected', async (t) => {
  const { owner, overview, invite, add, update, group, create, change, remove } = await setup(t)
  const a = await invite(), b = await invite(), c = await invite()
  const r = await add(a), other = await add()
  const planned = update(r, [a], [a,b])
  const g = group([b], [planned])
  const before = await overview()
  for (const updates of [[], [planned, planned], [planned, update(other, [], [])],
    [update(r, [a,c], [a,b,c])], [update(r, [], [b])], [update(r, [a], [a,b,c])], [update(r, [a], [a])],
    [{ ...planned, previousVersion: revision() }], [{ ...planned, resource: { ...planned.resource, vaultId: 'new' } }]]) {
    await assert.rejects(create({ ...g, updates }), status(409))
  }
  for (const memberIds of [[a,a], Array.from({ length: 33 }, revision), ['not-an-id']]) {
    await assert.rejects(create({ ...g, memberIds }), status(422))
  }
  await assert.rejects(create({ ...g, wrapped: 'plaintext' }), status(422))
  assert.deepEqual(await overview(), before)
  await create(g)
  await assert.rejects(owner('PUT', groups + '/' + g.id, g), status(428))
  await assert.rejects(owner('DELETE', groups + '/' + g.id, { updates: [] }), status(428))
  await assert.rejects(change(g, group([], [update(other, [], [])])), status(409))
  await assert.rejects(remove(g, []), status(409))
})

test('a skipped group, resource, direct grant or audit write cannot partially commit', async (t) => {
  const { db, invite, add, update, group, create, overview, remove } = await setup(t)
  const a = await invite()
  const first = await add(), second = await add()
  const updates = [first, second].map((r) => update(r, [], [a]))
  const g = group([a], updates)
  const before = await overview()
  for (const trigger of [
    'BEFORE INSERT ON team_groups',
    'BEFORE INSERT ON team_group_versions',
    'BEFORE INSERT ON team_resource_direct',
    "BEFORE UPDATE ON team_resources WHEN OLD.id='" + second.id + "'",
    'BEFORE INSERT ON team_versions',
    'BEFORE INSERT ON team_changes',
  ]) {
    db.exec('CREATE TRIGGER stop_write ' + trigger + ' BEGIN SELECT RAISE(IGNORE); END')
    await assert.rejects(create(g), status(409))
    db.exec('DROP TRIGGER stop_write')
    assert.deepEqual(await overview(), before)
    assert.equal(db.prepare('SELECT COUNT(*) n FROM team_versions').get().n, 2)
    for (const table of ['team_group_guard', 'team_groups', 'team_group_versions', 'team_resource_direct'])
      assert.equal(db.prepare('SELECT COUNT(*) n FROM ' + table).get().n, 0)
  }
  await create(g)
  const saved = await overview()
  db.exec("CREATE TRIGGER stop_remove BEFORE DELETE ON team_resource_direct BEGIN SELECT RAISE(ABORT,'broken'); END")
  const revoke = updates.map((u) => update(u.resource, [], []))
  await assert.rejects(remove(g, revoke), /broken/)
  assert.deepEqual(await overview(), saved)
  db.exec('DROP TRIGGER stop_remove')
  await remove(g, revoke)
  assert.deepEqual((await overview()).groups, [])
})

test('stale sessions, sponsor revocation during write and stale resource races are rejected atomically', async (t) => {
  const { sql, db, owner, invite, add, update, group, create, overview } = await setup(t)
  const sponsor = await invite(), guest = await invite(sponsor)
  const r = await add(), batch = sql.batch
  const g = group([guest], [update(r, [], [guest])])
  sql.batch = (statements) => {
    db.prepare('UPDATE team_members SET active=0 WHERE id=?').run(sponsor)
    return batch(statements)
  }
  await assert.rejects(create(g), status(409))
  assert.equal((await overview()).resources[0].version, r.version)
  assert.equal((await overview()).groups.length, 0)
  sql.batch = batch
  const live = await invite()
  const plan = group([live], [update(r, [], [live])])
  const competing = update(r, [], []).resource
  sql.batch = async (statements) => {
    await owner('PUT', resources + '/' + r.id, competing, r.version)
    return batch(statements)
  }
  await assert.rejects(create(plan), status(409))
  assert.equal((await overview()).resources[0].version, competing.version)
  assert.equal((await overview()).groups.length, 0)
  sql.batch = (statements) => {
    db.exec('DELETE FROM sessions')
    return batch(statements)
  }
  await assert.rejects(create(group([live], [update(competing, [], [live])])), status(409))
  assert.equal(db.prepare('SELECT count(*) n FROM team_groups').get().n, 0)
  assert.equal(db.prepare('SELECT version FROM team_resources').get().version, competing.version)
})

test('group IDs and versions are retired, old direct access can be pruned only after invalidation', async (t) => {
  const { db, sql, owner, invite, add, update, group, create, change, remove, detail } = await setup(t)
  const a = await invite(), b = await invite()
  const initial = await add(a)
  db.prepare('UPDATE team_members SET expires_at=0 WHERE id=?').run(a)
  const u = update(initial, [], [b])
  const g = group([b], [u])
  await create(g)
  assert.deepEqual((await detail(initial)).directIds, [])
  const unlink = update(u.resource, [], [])
  await remove(g, [unlink])
  await assert.rejects(create({ ...group([], []), id: g.id }), status(409))
  await assert.rejects(create({ ...group([], []), version: g.version }), status(409))
  const empty = group([], [])
  await create(empty)
  await assert.rejects(change(empty, { ...group([], []), version: g.version }), status(409))
  await assert.rejects(ownerTeam(sql, { id: randomUUID() }, 'POST', groups, group([], [])), status(401))
  await assert.rejects(create(group([a], [])), status(409))
  const attach = group([b], [update(unlink.resource, [], [b])])
  await create(attach)
  assert.equal((await owner('GET', '/v1/team')).groups.length, 2)
  db.exec('DELETE FROM owner')
  for (const table of ['team_groups', 'team_group_versions', 'team_resource_direct', 'team_versions'])
    assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get().n, 0)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('replacing a disjoint 32-resource group rewrites all 64 resources in one bounded batch', async (t) => {
  const { invite, add, update, group, create, change, overview, sql } = await setup(t)
  const reader = await invite()
  const originals = []
  for (let i = 0; i < 64; i++) originals.push(await add())
  const first = originals.slice(0, 32).map((r) => update(r, [], [reader]))
  const g = group([reader], first)
  await create(g)
  const unlink = first.map(({ resource }) => update(resource, [], []))
  const attach = originals.slice(32).map((r) => update(r, [], [reader]))
  const next = group([reader], [...unlink, ...attach], attach.map(({ resource }) => resource.id))
  const batch = sql.batch
  let calls = 0
  sql.batch = (statements) => {
    calls++
    assert.ok(statements.length <= 50)
    return batch(statements)
  }
  await change(g, next)
  assert.equal(calls, 1)
  const state = await overview()
  assert.equal(state.resources.filter((r) => Object.hasOwn(r, 'directIds')).length, 32)
  assert.equal(state.changeCount, 1 + 64 + 32 + 64)
  const targets = new Map(next.updates.map(({ resource }) => [resource.id, resource.version]))
  assert.ok(state.resources.every((r) => r.version === targets.get(r.id)))
  assert.deepEqual(state.groups[0].resourceIds, next.resourceIds)
})

test('an incomplete restore never silently converts group grants to direct access', async (t) => {
  const { db, owner, invite, add, update, group, create, remove, list } = await setup(t)
  const member = await invite()
  const item = await add()
  const attached = update(item, [], [member])
  const g = group([member], [attached])
  await create(g)
  assert.equal((await list(member)).resources.length,1)
  db.exec('DELETE FROM team_resource_direct')
  assert.equal((await list(member)).resources.length,0)
  const accidental = update(attached.resource, [member], [member])
  await assert.rejects(remove(g, [accidental]), status(409))
  await assert.rejects(owner('PUT', resources + '/' + item.id, accidental.resource, attached.resource.version), status(409))
  await assert.rejects(owner('DELETE', resources + '/' + item.id, null, attached.resource.version), status(409))
})
