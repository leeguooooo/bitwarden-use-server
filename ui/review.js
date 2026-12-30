import { duplicateIds } from './tools.js'

// Local checks only. Never retain passwords in the returned report.
function cardStatus(card, now) {
  const year = String(card?.expYear ?? '')
  const month = String(card?.expMonth ?? '')
  if (!/^(?:[0-9]{2}|[1-9][0-9]{3})$/.test(year) || !/^(?:0?[1-9]|1[0-2])$/.test(month)) return
  const yyyy = year.length === 2 ? 2000 + Number(year) : Number(year)
  const months = (yyyy - now.getFullYear()) * 12 + Number(month) - 1 - now.getMonth()
  return months < 0 ? 'expired' : months === 0 ? 'due' : undefined
}

function insecure(rule) {
  if (typeof rule?.uri !== 'string') return false
  try { return new URL(rule.uri).protocol === 'http:' } catch { return false }
}

export function review(items, now = new Date()) {
  const counts = new Map()
  for (const { login } of items) {
    const secret = login?.password
    if (secret) counts.set(secret, (counts.get(secret) || 0) + 1)
  }
  const reused = new Set(),
    short = new Set()
  const duplicate = duplicateIds(items), predictable = new Set()
  const alerts = new Set(duplicate), http = new Set(), due = new Set(), expired = new Set()
  for (const { id, login, card } of items) {
    if (Array.isArray(login?.uris) && login.uris.some(insecure)) {
      alerts.add(id)
      http.add(id)
    }
    const status = cardStatus(card, now)
    if (status) {
      alerts.add(id)
      if (status === 'expired') expired.add(id)
      else due.add(id)
    }
    const value = login?.password
    if (!value) continue
    if (typeof value === 'string' && (value === login.username || new Set(value).size === 1)) {
      predictable.add(id)
      alerts.add(id)
    }
    if (counts.get(value) > 1) reused.add(id)
    if ([...value].length < 12) short.add(id)
  }
  return { reused, short, alerts, http, due, expired, duplicate, predictable }
}

// This curated catalogue is intentionally local. Account URLs are never used
// as guide destinations or sent to an external availability service.
const guides = [
  ['GitHub',['github.com'],
    'https://docs.github.com/en/authentication/authenticating-with-a-passkey/managing-your-passkeys',
    'https://docs.github.com/en/authentication/securing-your-account-with-two-factor-authentication-2fa/configuring-two-factor-authentication'],
  ['Google',['accounts.google.com','myaccount.google.com'],
    'https://support.google.com/accounts/answer/13548313',
    'https://support.google.com/accounts/answer/185839'],
  ['GitLab',['gitlab.com'],
    'https://docs.gitlab.com/user/profile/account/two_factor_authentication/',
    'https://docs.gitlab.com/user/profile/account/two_factor_authentication/'],
  ['Dropbox',['dropbox.com','www.dropbox.com'],
    'https://help.dropbox.com/account-access/passkey-log-in',
    'https://help.dropbox.com/en-us/account-access/enable-2-factor-authentication'],
  ['Microsoft',['login.live.com','account.microsoft.com'],
    'https://support.microsoft.com/en-us/accounts-billing/security/create-save-passkey',null],
  ['Cloudflare',['dash.cloudflare.com'],null,
    'https://developers.cloudflare.com/fundamentals/user-profiles/2fa/'],
]
export function signInOptions(item) {
  const login = item?.login
  if (item?.type !== 1 || !login?.password || item.deletedDate || item.organizationId ||
      item.reprompt || item.viewPassword === false || !Array.isArray(login.uris) ||
      (login.fido2Credentials != null && !Array.isArray(login.fido2Credentials))) return []
  const sites = new Set()
  for (const rule of login.uris) {
    if (rule?.match != null && ![0,1,2,3].includes(rule.match)) continue
    const uri = rule?.uri
    if (typeof uri !== 'string' || !/^https:\/\/[a-z0-9.-]+(?::443)?(?:[/?#]|$)/i.test(uri) ||
        /[\s\\]/.test(uri)) continue
    try {
      const u = new URL(uri)
      if (u.protocol==='https:' && !u.port && !u.username && !u.password) sites.add(u.hostname)
    } catch { /* malformed imported URL */ }
  }
  const options = []
  for (const [service, hosts, passkey, second] of guides) {
    if (!hosts.some(host=>sites.has(host))) continue
    if (passkey && !login.fido2Credentials?.length) options.push({service,kind:'passkeyGuide',url:passkey})
    if (second && !login.totp) options.push({service,kind:'factorGuide',url:second})
  }
  return options
}
