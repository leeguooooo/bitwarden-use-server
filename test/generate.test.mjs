import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { generatePassword } from '../ui/generate.js'
import { generateCommand } from '../cli/generate.mjs'
import { CliError, translator, describeError } from '../cli/language.mjs'

const en = translator('en')
const cli = fileURLToPath(new URL('../cli/bwu.mjs', import.meta.url))

test('password defaults remain URL-safe, each enabled class is required and disabled classes stay absent', () => {
  assert.ok(/^[a-zA-Z0-9_-]{24}$/.test(generatePassword()))
  const patterns = [/[a-z]/, /[A-Z]/, /[0-9]/, /[-_!@#$%^&*+=?]/]
  for (let mask = 1; mask < 16; mask++) {
    const policy = Object.freeze({
      length: mask === 15 ? 128 : 8,
      lower: !!(mask & 1),
      upper: !!(mask & 2),
      digits: !!(mask & 4),
      symbols: !!(mask & 8),
      extendedSymbols: mask === 8,
      avoidAmbiguous: true,
    })
    const result = generatePassword(policy)
    assert.equal(result.length, policy.length)
    assert.ok(!/[0Oo1Il]/.test(result))
    patterns.forEach((pattern, index) => {
      assert.equal(pattern.test(result), !!(mask & (1 << index)))
    })
  }
})

test('PIN keeps leading zero, discards biased byte range, and clears random buffers', (t) => {
  const buffers = []
  t.mock.method(crypto, 'getRandomValues', (data) => {
    buffers.push(data)
    data.fill(255)
    if (buffers.length === 2) data.set([250, 0, 1, 2, 3, 4, 249])
    return data
  })
  assert.equal(generatePassword({ mode: 'pin' }), '012349')
  assert.equal(buffers.length, 2)
  assert.ok(buffers.every((data) => data.every((byte) => byte === 0)))
})

test('rejected bytes, missing character classes and RNG exceptions never trigger a fallback', (t) => {
  let byte = 255
  let count = 0
  const mock = t.mock.method(crypto, 'getRandomValues', (data) => {
    if (++count > 1024) throw Error('excessive RNG calls')
    return data.fill(byte)
  })
  assert.throws(() => generatePassword({ mode: 'pin' }), /Random sampling failed/)
  byte = 0
  assert.throws(() => generatePassword(), /Random sampling failed/)
  mock.mock.mockImplementation(() => { throw Error('synthetic-error-detail') })
  assert.throws(() => generateCommand([], en), (e) => describeError(e, 'en') === en('failed'))
})

test('validate explicit settings and incompatible generator flags before drawing', (t) => {
  const mock = t.mock.method(crypto, 'getRandomValues', () => { throw Error('unexpected draw') })
  for (const options of [
    null, [], 'pin', { length: '8' }, { length: 7 }, { length: 129 }, { length: 8.5 },
    { mode: 'other' }, { mode: 'pin', lower: false }, { mode: 'pin', length: 3 },
    { mode: 'pin', length: 13 }, { symbols: false, extendedSymbols: true },
    { lower: false, upper: false, digits: false }, { lower: 'false' }, { typo: true },
  ]) assert.throws(() => generatePassword(options), RangeError)
  for (const argv of [
    ['--length'], ['--length', '08'], ['--length', '8.5'], ['--length', '8', '--length', '12'],
    ['--pin', '--pin'], ['--pin', '--no-upper'], ['--pin', '--avoid-ambiguous'],
    ['--no-symbols', '--extended-symbols'], ['--no-upper', '--no-lower', '--no-digits', '--no-symbols'],
    ['--help', '--pin'], ['--unknown'],
  ]) assert.throws(() => generateCommand(argv, en), CliError)
  assert.equal(mock.mock.callCount(), 0)
})

test('CLI supports class selection, PIN boundaries and plain-text warnings in all three languages', () => {
  assert.ok(/^[a-z]{15}$/.test(generateCommand(
    ['--no-upper', '--no-digits', '--no-symbols', '--length', '15'], en,
  )))
  for (const length of [4, 12]) {
    const pin = generateCommand(['--length', String(length), '--pin'], en)
    assert.equal(pin.length, length)
    assert.ok(/^[0-9]+$/.test(pin))
  }
  for (const [lang, warning] of [['en', 'plain text'], ['zh', '明文'], ['ja', '平文']]) {
    const t = translator(lang)
    const text = generateCommand(['--help'], t)
    assert.ok(text.includes(warning) && text.includes('--pin') && text.includes('--length'))
    assert.throws(() => generateCommand(['--pin', '--length', '3'], t), (e) =>
      e instanceof CliError && e.message === t('generateInvalid'))
  }
})

test('CLI entrypoint needs no vault. Invalid arguments emit neither output nor supplied values', () => {
  const run = (...args) => spawnSync(process.execPath, [cli, '--lang', 'en', 'generate', ...args], {
    encoding: 'utf8', timeout: 5000, env: { HOME: '/nonexistent' },
  })
  const result = run('--pin', '--length', '8')
  assert.equal(result.status, 0)
  assert.ok(/^\d{8}\r?\n$/.test(result.stdout))
  assert.equal(result.stderr, '')
  const failed = run('--length', 'synthetic-must-not-echo')
  assert.equal(failed.status, 1)
  assert.ok(!failed.stdout)
  assert.equal(failed.stderr.trim(), en('generateInvalid'))
})

test('offline phrases preserve EFF order, discard incomplete buckets and clear buffers', async (t) => {
  const { words } = await import('../ui/words.js')
  assert.equal(new Set(words).size, 7776)
  assert.ok(words.every(w => /^[a-z]+(-[a-z]+)?$/.test(w)))
  const buffers = []
  t.mock.method(crypto, 'getRandomValues', bytes => {
    buffers.push(bytes)
    bytes.fill(255)
    // 62208 is the first rejected value. 62207 selects the last word.
    if (buffers.length === 2) bytes.set([243,0,242,255,0,0,0,1,0,2,0,3,0,4])
    return bytes
  })
  assert.equal(generateCommand(['--words'], en), 'zoom.abacus.abdomen.abdominal.abide.abiding')
  assert.equal(buffers.length, 2)
  assert.ok(buffers.every(bytes => bytes.every(v => v === 0)))
  assert.throws(() => generatePassword({mode:'words'}), /Random sampling failed/)
})

test('phrase limits, duplicate modes and conflicting CLI options', () => {
  assert.equal(generateCommand(['--words','--length','10'],en).split('.').length,10)
  for (const args of [['--pin'],['--words'],['--no-lower'],['--length','5'],['--length','11']])
    assert.throws(() => generateCommand(['--words', ...args],en), CliError)
})
