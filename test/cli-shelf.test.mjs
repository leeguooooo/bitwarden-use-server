import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { shelfCommand, validShelfArgs } from '../cli/shelf.mjs'
import { CliError, translator, describeError } from '../cli/language.mjs'

const id = crypto.randomUUID()
const entry = Object.freeze({
  id, name: 'Test\u001b[31m\n\r\u202e\u009b\u2028%', type: 1,
  storedAt: '2026-12-31T00:00:00Z', expiresAt: '2027-01-31T00:00:00Z',
  revisionDate: '2026-12-31T00:00:01Z',
  notes: 'unprinted-note', login: { password: 'unprinted-value' },
})
const en = translator('en')

function fixture(t) {
  const out = [], err = [], calls = []
  t.mock.method(console, 'log', (...args) => out.push(args.join(' ')))
  t.mock.method(console, 'error', (...args) => err.push(args.join(' ')))
  const vault = {
    list: async () => { calls.push('active'); return [entry] },
    shelf: async (bucket) => { calls.push(bucket); return [entry] },
    shelve: async (...args) => calls.push(['move', ...args]),
    restoreShelved: async (...args) => calls.push(['restore', ...args]),
    purgeShelved: async (...args) => calls.push(['purge', ...args]),
  }
  const run = (bucket, args, ask, tr = en) =>
    shelfCommand(bucket, args, vault, { t: tr, safe: String, ask })
  return { out, err, calls, vault, run }
}

test('shelf verbs require exact IDs, reject flags and unknown locations before reading the vault', async (t) => {
  const { run, calls } = fixture(t)
  for (const args of [
    [], ['list', id], ['move'], ['move', 'name'], ['restore', id.slice(0, 12)],
    ['purge', id, '--yes'], ['purge', id + '\n'], ['purge', '../' + id], ['remove', id],
  ]) {
    assert.equal(validShelfArgs('archive', args), false)
    await assert.rejects(run('trash', args), CliError)
  }
  await assert.rejects(run('other', ['list']), CliError)
  assert.deepEqual(calls, [])
})

test('list outputs only safe labels, ID and dates, including localized empty states', async (t) => {
  const { run, out, err, calls, vault } = fixture(t)
  await run('archive', ['list'])
  assert.deepEqual(calls, ['archive'])
  assert.equal(out.length, 1)
  assert.ok(out[0].includes(id) && out[0].includes('Test'))
  assert.match(out[0], /Stored 2026-12-31.*Expires 2027-01-31/)
  assert.doesNotMatch(out[0], /[\x00-\x1f\x7f-\x9f\u2028-\u202e]|unprinted|00:00:01/)
  assert.deepEqual(err, [])
  vault.shelf = async () => [{ ...entry, expiresAt: 'unprinted-metadata', storedAt: null }]
  await run('trash', ['list'])
  assert.doesNotMatch(out[1], /Expires|Stored|unprinted/)
  vault.shelf = async () => []
  for (const lang of ['zh', 'en', 'ja']) {
    const tr = translator(lang)
    await run('trash', ['list'], undefined, tr)
    assert.equal(out.at(-1), tr('shelfEmpty', tr('trashLabel')))
  }
})

test('each mutation requires its own token, uses the correct source, and forwards original revision', async (t) => {
  const { run, out, err, calls } = fixture(t)
  for (const lang of ['zh', 'en', 'ja']) {
    for (const bucket of ['archive', 'trash']) {
      for (const action of ['move', 'restore', 'purge']) {
        const token = action === 'move' ? bucket : action
        const tr = translator(lang)
        const source = action === 'move' ? 'active' : bucket
        calls.length = 0
        await assert.rejects(run(bucket, [action, id], async () => 'delete', tr),
          (e) => e instanceof CliError && e.message === tr('cancel'))
        assert.deepEqual(calls, [source])
        await run(bucket, [action, id], async (label) => {
          assert.ok(label.includes(token))
          assert.ok(label.includes(tr(bucket === 'archive' ? 'archiveLabel' : 'trashLabel')))
          return token
        }, tr)
        assert.deepEqual(calls, [source, source, [action, entry, bucket]])
        assert.equal(calls[2][1], entry)
        assert.ok(out.at(-1).includes(id))
      }
    }
  }
  assert.equal(out.length, 18)
  assert.equal(err.filter((message) => /30/.test(message) && !message.includes(id)).length, 6)
  assert.doesNotMatch(out.join(''), /Test|unprinted/)
  assert.doesNotMatch(err.join(''), /unprinted|[\x00-\x1f\x7f-\x9f\u2028-\u202e]/)
})

test('missing, duplicate, malformed and stale items fail closed without success output', async (t) => {
  const { run, out, calls, vault } = fixture(t)
  for (const items of [[], [entry, entry], [{ ...entry, id: 'bad' }]]) {
    vault.shelf = async () => items
    await assert.rejects(run('trash', ['purge', id], () => assert.fail('unexpected prompt')), CliError)
  }
  assert.deepEqual(calls, [])
  vault.shelf = async () => [entry]
  vault.purgeShelved = async () => { throw Error('unprinted-error') }
  await assert.rejects(run('archive', ['purge', id], async () => 'purge'),
    (e) => describeError(e, 'en') === en('failed'))
  assert.deepEqual(out, [])
})

test('CLI advertises both locations and rejects invalid input before profile access', () => {
  const path = fileURLToPath(new URL('../cli/bwu.mjs', import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [path, '--lang', 'en', ...args], {
    encoding: 'utf8', timeout: 5000, env: { HOME: '/nonexistent' },
  })
  const help = run('help')
  assert.equal(help.status, 0)
  assert.match(help.stdout, /archive move <ID>.*archive purge <ID>/)
  assert.match(help.stdout, /trash restore <ID>/)
  assert.match(help.stdout, /remove <ID>/)
  const invalid = run('trash', 'purge', 'unprinted-input')
  assert.equal(invalid.status, 1)
  assert.equal(invalid.stderr.trim(), en('invalid'))
  assert.equal(invalid.stdout, '')
  const valid = run('archive', 'list')
  assert.equal(valid.status, 1)
  assert.equal(valid.stderr.trim(), en('setupFirst'))
})
