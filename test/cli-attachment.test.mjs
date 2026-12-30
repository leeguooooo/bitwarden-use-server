import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { attachment, validAttachmentArgs } from '../cli/attachment.mjs'
import { translator } from '../cli/language.mjs'

const id = crypto.randomUUID()
const fid = crypto.randomUUID()
const files = [{ id: fid, fileName: '../../fake' }]
const items = [{ id, name: 'fixture', attachments: files }]
const options = { t: translator('en'), safe: String, ask: async () => 'cancel' }
test('attachments require exact identifiers, explicit output and confirmation', async () => {
  for (const args of [['list', 'sample'], ['list', id, fid], ['upload', id], ['download', id, fid],
    ['remove', id, fid, '--yes'], ['remove', id, 'file.txt']]) assert.equal(validAttachmentArgs(args), false)
  let calls = 0
  const store = { removeAttachment() { calls++ } }
  await assert.rejects(attachment(['remove', id, fid], items, store, options), /Canceled/)
  await assert.rejects(attachment(['remove', id, crypto.randomUUID()], items, store, options), /not found/)
  assert.equal(calls, 0)
  await attachment(['remove', id, fid], items, store, { ...options, ask: async () => 'remove' })
  assert.equal(calls, 1)
})
test('attachments reject symlinks, oversized inputs and overwrites, and wipe output bytes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'attachments-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dest = join(dir, 'out')
  const link = join(dir, 'link')
  const large = join(dir, 'large')
  writeFileSync(large, new Uint8Array(1048577))
  symlinkSync(large, link)
  let bytes
  const store = { download: async () => (bytes = Uint8Array.of(1, 2, 3)) }
  const call = (...args) => attachment(args, items, store, options)
  await assert.rejects(call('upload', id, large), /1 MiB/)
  await assert.rejects(call('upload', id, link), { code: 'ELOOP' })
  await call('download', id, fid, dest)
  assert.deepEqual([...bytes], [0, 0, 0])
  assert.equal(statSync(dest).mode & 0o077, 0)
  assert.deepEqual([...readFileSync(dest)], [1, 2, 3])
  for (const target of [dest, link]) {
    await assert.rejects(call('download', id, fid, target), { code: 'EEXIST' })
    assert.deepEqual([...bytes], [0, 0, 0])
  }
  assert.equal(statSync(large).size, 1048577)
})
