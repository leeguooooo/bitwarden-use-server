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
