import { CliError } from './language.mjs'

const uuid = (id) => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)

export function validShelfArgs(bucket, args) {
  if (!['archive', 'trash'].includes(bucket) || !Array.isArray(args)) return false
  if (args[0] === 'list') return args.length === 1
  return args.length === 2 && ['move', 'restore', 'purge'].includes(args[0]) && uuid(args[1])
}

// Keep a name on a single line and distinguish it from the confirmation
// prompt. Do not pass whole item objects or remote metadata to the terminal.
function label(item, safe) {
  const name = typeof item.name === 'string' ? item.name : ''
  return safe(JSON.stringify(name).replace(/[\u0080-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')))
}

function timestamp(value) {
  if (!Number.isSafeInteger(value) &&
      !(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value))) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

export async function shelfCommand(bucket, args, vault, { ask, safe, t }) {
  if (!validShelfArgs(bucket, args)) throw new CliError(t('invalid'))
  const [action, id] = args
  const location = t(bucket === 'archive' ? 'archiveLabel' : 'trashLabel')
  const items = action === 'move' ? await vault.list() : await vault.shelf(bucket)
  if (!Array.isArray(items) || items.some((item) => !uuid(item?.id))) throw new CliError(t('failed'))
  if (action === 'list') {
    if (!items.length) console.log(t('shelfEmpty', location))
    for (const item of items) {
      const stored = timestamp(item.storedAt)
      const expiry = timestamp(item.expiresAt)
      const row = [item.id, label(item, safe)]
      if (stored) row.push(t('shelfStored', stored))
      if (expiry) row.push(t('shelfExpires', expiry))
      console.log(row.join(' · '))
    }
    return
  }
  const matches = items.filter((item) => item.id === id)
  if (matches.length !== 1) throw new CliError(t('shelfMissing'))
  const [item] = matches
  console.error(id, label(item, safe))
  if (action === 'move') {
    if (bucket === 'trash') console.error(t('trashExpiry'))
    if ((await ask(t('shelfMove', location, bucket))) !== bucket) throw new CliError(t('cancel'))
    await vault.shelve(item, bucket)
    console.log(t('shelfMoved', id, location))
  } else if (action === 'restore') {
    if ((await ask(t('shelfRestore', location))) !== 'restore') throw new CliError(t('cancel'))
    await vault.restoreShelved(item, bucket)
    console.log(t('shelfRestored', id))
  } else {
    if ((await ask(t('shelfPurge', location))) !== 'purge') throw new CliError(t('cancel'))
    await vault.purgeShelved(item, bucket)
    console.log(t('shelfPurged', id))
  }
}
