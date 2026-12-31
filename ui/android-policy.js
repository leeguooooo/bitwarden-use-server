import { totp } from './totp.js'
import { personalAccess } from './personal-access.js'
const exact = /^keytomo-app:\/\/[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+\/sha256\/[0-9a-f]{64}$/

export function validBinding(value) {
  return typeof value === 'string' && exact.test(value)
}

// No host equivalence, regexes, wildcards, Android package aliases or website fallback.
export function candidates(items, binding, purpose = 'password') {
  if (!validBinding(binding) || !['password','otp'].includes(purpose)) return []
  const field=purpose==='otp'?'totp':'password'
  return items.filter((item) => {
    const login = item?.login
    if (
      item?.type !== 1 ||
      !personalAccess(item) ||
      typeof login?.[field] !== 'string' ||
      !login[field] ||
      typeof login.username !== 'string' ||
      !login.username.trim() || login.username.length>256 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(login.username)
    )
      return false
    return (
      Array.isArray(login.uris) &&
      login.uris.some((entry) => entry?.uri === binding && [null, undefined, 0, 1, 3].includes(entry.match))
    )
  })
}

// Only the identity crosses the bridge before Android's native confirmation.
// A challenge authorizes one computation, not a reusable code generator.
export function codeChoice(item,binding) {
  if (!candidates([item],binding,'otp').length) throw Error('Unavailable')
  const {username:user,totp:seed}=item.login
  let spent=false
  return {
    request:{binding,user},
    async approve(challenge,now=Date.now) {
      if (spent) throw Error('Unavailable')
      spent=true
      if (typeof challenge!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(challenge))
        throw Error('Unavailable')
      const generated=now()
      const {code,expires}=await totp(seed,generated)
      const checked=now()
      if (!candidates([item],binding,'otp').length || item.login.username!==user || item.login.totp!==seed ||
          checked<generated || expires-checked<=1000) throw Error('Unavailable')
      return {binding,challenge,code,generated,expires}
    },
  }
}
