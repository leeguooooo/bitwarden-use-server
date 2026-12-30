const exact = /^keytomo-app:\/\/[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+\/sha256\/[0-9a-f]{64}$/

export function validBinding(value) {
  return typeof value === 'string' && exact.test(value)
}

// No host equivalence, regexes, wildcards, Android package aliases or website fallback.
export function candidates(items, binding) {
  if (!validBinding(binding)) return []
  return items.filter((item) => {
    const login = item?.login
    if (
      item?.type !== 1 ||
      item.reprompt ||
      item.deletedDate ||
      item.organizationId ||
      item.viewPassword === false ||
      typeof login?.password !== 'string' ||
      !login.password ||
      typeof login.username !== 'string' ||
      !login.username
    )
      return false
    return (
      Array.isArray(login.uris) &&
      login.uris.some((entry) => entry?.uri === binding && [null, undefined, 0, 1, 3].includes(entry.match))
    )
  })
}
