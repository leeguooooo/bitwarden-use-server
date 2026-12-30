// The ciphertext lives only in the current Vault instance. The OS holds a random
// device-only key and requires a fresh Touch ID check on every read.
export function supported() {
  return (
    globalThis.__KEYTUFT_MAC__ === true &&
    globalThis.location?.origin !== undefined &&
    ['tauri://localhost/', 'tauri://localhost/index.html'].includes(location.href) &&
    typeof globalThis.__TAURI_INTERNALS__?.invoke === 'function'
  )
}

function channel(action) {
  if (!supported()) throw Error('当前环境不支持 Touch ID')
  let locale = globalThis.navigator?.language || 'en'
  try {
    locale = globalThis.localStorage?.getItem('keytomo.locale') || locale
  } catch {}
  return globalThis.__TAURI_INTERNALS__.invoke('biometric', { action, locale })
}

async function deviceKey(action, usage) {
  const result = await channel(action).catch(() => {
    throw Error('Touch ID 不可用或已取消，请使用主密码')
  })
  if (!Array.isArray(result) || result.length !== 32) throw Error('设备密钥不可用')
  const raw = Uint8Array.from(result)
  result.fill(0)
  try {
    return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [usage])
  } finally {
    raw.fill(0)
  }
}

function parameters(iv, origin, email) {
  return {
    name: 'AES-GCM',
    iv,
    additionalData: new TextEncoder().encode(
      JSON.stringify(['keytuft-touch-v1', origin, email.trim().toLowerCase()]),
    ),
  }
}

export async function enable(origin, email, key) {
  if (key.length !== 64) throw Error('不支持此密码库密钥')
  const device = await deviceKey('enroll', 'encrypt')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(parameters(iv, origin, email), device, key)
  return { iv, data }
}

export async function resume(origin, email, packet) {
  const device = await deviceKey('unlock', 'decrypt')
  const bytes = await crypto.subtle.decrypt(parameters(packet.iv, origin, email), device, packet.data)
  return new Uint8Array(bytes)
}

export async function disable() {
  await channel('forget')
}
