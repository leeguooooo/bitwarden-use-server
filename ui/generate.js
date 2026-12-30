import { words } from './words.js'
import { random } from './crypto.js'

const categories = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '-_',
}
const flags = [...Object.keys(categories), 'avoidAmbiguous', 'extendedSymbols']

function invalid() {
  throw new RangeError('Invalid generator settings')
}

// Discard the incomplete last bucket before modulo. Keep PINs as strings
// throughout so an initial zero is as likely as any other digit.
function draw(length, groups) {
  const alphabet = groups.join('')
  const limit = 256 - (256 % alphabet.length)
  const size = Math.max(32, length * 2)
  let value = ''
  // Bound refills as well as candidate retries. A broken RNG that always
  // returns rejected bytes must fail closed instead of hanging the UI.
  for (let refill = 0; refill < 512; refill++) {
    const bytes = random(size)
    try {
      if (!(bytes instanceof Uint8Array) || bytes.length !== size) throw Error('Random sampling failed')
      for (const byte of bytes) {
        if (byte >= limit) continue
        value += alphabet[byte % alphabet.length]
        if (value.length !== length) continue
        // Whole-candidate rejection gives each valid password equal probability.
        if (groups.every((group) => [...group].some((char) => value.includes(char)))) return value
        value = ''
      }
    } finally {
      if (bytes instanceof Uint8Array) bytes.fill(0)
    }
  }
  throw Error('Random sampling failed')
}

function phrase(count) {
  if (count < 6 || count > 10 || words.length !== 7776) invalid()
  const limit = 65536 - (65536 % words.length)
  const result = []
  for (let attempt = 0; attempt < 32; attempt++) {
    const bytes = random(32)
    try {
      if (!(bytes instanceof Uint8Array) || bytes.length !== 32) throw Error('Random sampling failed')
      for (let i = 0; i < 32; i += 2) {
        const index = bytes[i] * 256 + bytes[i + 1]
        if (index >= limit) continue
        result.push(words[index % words.length])
        if (result.length === count) return result.join('.')
      }
    } finally {
      if (bytes instanceof Uint8Array) bytes.fill(0)
    }
  }
  throw Error('Random sampling failed')
}

export function generatePassword(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) invalid()
  const settings = { ...options }
  const { mode = 'password', length = mode === 'pin' || mode === 'words' ? 6 : 24 } = settings
  if (!Number.isInteger(length)) invalid()
  for (const key of Object.keys(settings)) {
    if (key === 'mode' || key === 'length') continue
    if (mode !== 'password' || !flags.includes(key) || typeof settings[key] !== 'boolean') invalid()
  }
  if (mode === 'words') return phrase(length)
  if (mode === 'pin') {
    if (length < 4 || length > 12) invalid()
    return draw(length, [categories.digits])
  }
  if (mode !== 'password' || length < 8 || length > 128) invalid()
  if (settings.extendedSymbols && settings.symbols === false) invalid()
  const groups = []
  for (const [key, chars] of Object.entries(categories)) {
    if (settings[key] === false) continue
    const alphabet = key === 'symbols' && settings.extendedSymbols ? '!@#$%^&*-_+=?' : chars
    groups.push(settings.avoidAmbiguous ? alphabet.replace(/[0Oo1Il]/g, '') : alphabet)
  }
  if (!groups.length || (groups.length === 1 && groups[0] === categories.symbols)) invalid()
  return draw(length, groups)
}
