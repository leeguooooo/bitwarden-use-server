// RFC 6238 / RFC 4226. Accept Bitwarden's Base32 secrets and otpauth TOTP URIs.
function invalid() {
  throw Error('不支持的动态验证码配置')
}
function base32(input) {
  const text = input.toUpperCase().replace(/\s/g, '').replace(/=+$/, '')
  if (!text || ![0, 2, 4, 5, 7].includes(text.length % 8)) invalid()
  const output = new Uint8Array(Math.floor((text.length * 5) / 8))
  let buffer = 0,
    bits = 0,
    offset = 0
  for (const c of text) {
    const digit = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c)
    if (digit < 0) invalid()
    buffer = (buffer << 5) | digit
    bits += 5
    if (bits >= 8) {
      bits -= 8
      output[offset++] = buffer >>> bits
      buffer &= (1 << bits) - 1
    }
  }
  if (buffer) invalid()
  return output
}
export async function totp(input, now = Date.now()) {
  if (typeof input !== 'string' || input.length > 4096) invalid()
  let secret = input,
    period = 30,
    digits = 6,
    hash = 'SHA-1'
  if (/^otpauth:/i.test(input)) {
    let u
    try {
      u = new URL(input)
    } catch {
      invalid()
    }
    if (u.host !== 'totp' || u.username || u.password) invalid()
    const params = u.searchParams
    secret = params.get('secret')
    period = Number(params.get('period') ?? 30)
    digits = Number(params.get('digits') ?? 6)
    hash = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' }[
      (params.get('algorithm') || 'SHA1').toUpperCase()
    ]
    if (
      !secret ||
      !hash ||
      ![6, 7, 8].includes(digits) ||
      !Number.isInteger(period) ||
      period < 1 ||
      period > 86400
    )
      invalid()
  }
  const raw = base32(secret)
  try {
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash }, false, ['sign'])
    const counter = new DataView(new ArrayBuffer(8))
    const step = Math.floor(now / 1000 / period)
    counter.setBigUint64(0, BigInt(step))
    const mac = new DataView(await crypto.subtle.sign('HMAC', key, counter))
    const offset = mac.getUint8(mac.byteLength - 1) & 15
    const n = mac.getUint32(offset) & 0x7fffffff
    return { code: String(n % 10 ** digits).padStart(digits, '0'), expires: (step + 1) * period * 1000 }
  } finally {
    raw.fill(0)
  }
}
