// Local checks only. Never retain passwords in the returned report.
export function review(items) {
  const counts = new Map()
  for (const { login } of items) {
    const secret = login?.password
    if (secret) counts.set(secret, (counts.get(secret) || 0) + 1)
  }
  const reused = new Set(),
    short = new Set()
  for (const { id, login } of items) {
    const value = login?.password
    if (!value) continue
    if (counts.get(value) > 1) reused.add(id)
    if ([...value].length < 12) short.add(id)
  }
  return { reused, short }
}
