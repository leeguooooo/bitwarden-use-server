import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dataDir } from '../cli/data-dir.mjs'
import { deployment } from '../cli/server.mjs'
import { deploy } from '../scripts/deploy.mjs'

const id = 'a'.repeat(32), uuid = '20000000-aaaa-bbbb-cccc-000000000001'
function folders(t) {
  const top = mkdtempSync(join(tmpdir(), 'keytomo-data-'))
  t.after(() => rmSync(top, { recursive: true, force: true }))
  const home = join(top, 'home'), program = join(top, 'program')
  mkdirSync(home)
  mkdirSync(program)
  return { top, home, program, shared: join(home, '.local/share/keytomo') }
}

test('only a packaged build without keys beside it uses the folder of the user', t => {
  const { home, program, shared } = folders(t)
  assert.equal(dataDir(program, home), program)
  writeFileSync(join(program, 'RELEASE'), 'v1.0.0\n')
  assert.equal(dataDir(program, home), shared)
  mkdirSync(join(program, '.local/cloud'), { recursive: true })
  assert.equal(dataDir(program, home), program)
})

test('install.sh and Homebrew find the same keys', t => {
  const { home, program, shared } = folders(t)
  writeFileSync(join(program, 'RELEASE'), 'v1.0.0\n')
  mkdirSync(join(shared, '.local/cloud', id), { recursive: true })
  writeFileSync(join(shared, '.local/cloud', id, 'state.json'), 'kept')
  assert.equal(dataDir(program, home), shared)
  symlinkSync(join(shared, '.local'), join(program, '.local'))
  assert.equal(readFileSync(join(dataDir(program, home), '.local/cloud', id, 'state.json'), 'utf8'), 'kept')
})

test('keys survive an upgrade that deletes the old program folder', async t => {
  const { top, home, program } = folders(t)
  writeFileSync(join(program, 'RELEASE'), 'v1.0.0\n')
  const dbs = []
  let used
  const options = {
    dir: program, base: dataDir(program, home), check: async () => false,
    run(args) {
      if (args[0] === 'whoami') return JSON.stringify({ loggedIn: true, accounts: [{ id }] })
      if (args[1] === 'list') return JSON.stringify(dbs)
      if (args[1] === 'create') dbs.push({ name: args[2], uuid })
      if (args[0] !== 'deploy') return ''
      used = JSON.parse(readFileSync(args[args.indexOf('--config') + 1]))
      return 'https://' + used.name + '.dev.workers.dev\n'
    },
  }
  const first = await deploy({}, options)
  assert.equal(existsSync(join(program, '.local')), false)
  assert.equal(used.main, join(program, 'worker/index.js'))
  const keys = readFileSync(first.secretFile, 'utf8')
  const next = join(top, 'next')
  renameSync(program, next)
  const base = dataDir(next, home)
  const found = deployment(first.origin, base)
  assert.equal(found.database, uuid)
  const second = await deploy({ account: id, upgradeOrigin: first.origin, database: uuid }, { ...options, dir: next, base })
  assert.equal(second.origin, first.origin)
  assert.equal(readFileSync(second.secretFile, 'utf8'), keys)
  assert.equal(used.main, join(next, 'worker/index.js'))
  assert.equal(used.assets.directory, join(next, 'ui'))
})
