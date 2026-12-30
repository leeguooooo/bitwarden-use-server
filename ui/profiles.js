// Bookmarks for the login form. These never contain vault data or session credentials.
const key = 'keytomo.savedProfiles'
function valid(row) {
  if (typeof row?.email !== 'string' || typeof row.origin !== 'string'
    || !/^[^\s@]+@[^\s@]+$/.test(row.email) || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(row.email))
    return false
  try {
    const url = new URL(row.origin)
    return url.protocol === 'https:' && row.origin === url.origin
  } catch { return false }
}

export function profileList(storage) {
  try {
    const data = JSON.parse(storage.getItem(key) || '[]')
    if (!Array.isArray(data)) return []
    return data.filter(valid).map(({origin, email}) => ({origin, email}))
  } catch { return [] }
}

export function rememberProfile(storage, origin, email, enable) {
  if (!valid({origin, email})) throw new RangeError()
  const rest = profileList(storage).filter(row => row.origin !== origin || row.email !== email)
  if (enable) rest.unshift({origin, email})
  if (rest.length) storage.setItem(key, JSON.stringify(rest))
  else storage.removeItem(key)
}
