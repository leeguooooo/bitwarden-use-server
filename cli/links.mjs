import { CliError } from './language.mjs'
import { linkGraph, linkKey, structure, structuredField, addField } from '../ui/fields.js'

const uuid = id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
export function linkArgs(args) {
  const [action, source, target] = args
  if (!uuid(source)) return false
  if (action === 'list') return args.length === 2
  return ['add','remove'].includes(action) && args.length === 3 && uuid(target) && source !== target
}

export async function linkCommand(args, vault, {t, safe, ask}) {
  if (!linkArgs(args)) throw new CliError(t('invalid'))
  const [action, id, targetId] = args
  const unavailable = () => { throw new CliError(t('linkUnavailable')) }
  function resolve(all) {
    const {targets, incoming} = linkGraph(all)
    const source = targets.get(id)
    // An alias is for navigation only. Mutations require the actual server IDs.
    if (source?.id !== id) unavailable()
    const target = targets.get(targetId)
    if (targetId && (target?.id !== targetId || targets.get(linkKey(target)) !== target)) unavailable()
    const outgoing = new Map()
    for (const [index, field] of (source.fields || []).entries()) {
      const meta = structure(field)
      if (meta?.kind === 'related') outgoing.set(index, targets.get(meta.value))
    }
    return {source, target, outgoing, incoming: incoming.get(source)}
  }
  const {source, target, outgoing, incoming} = resolve(await vault.list())
  if (action === 'list') {
    for (const row of outgoing.values()) {
      if (row && row !== source) console.log('->', row.id, safe(row.name))
      else console.log('->', t('linkUnavailable'))
    }
    for (const row of incoming || []) console.log('<-', row.id, safe(row.name))
    return
  }
  if (source.edit === false || !source.revisionDate || !target.revisionDate) unavailable()
  const indexes = [...outgoing].filter(([,row])=>row === target).map(([index])=>index)
  if (action === 'add' && indexes.length) throw new CliError(t('linkExists'))
  if (action === 'remove' && !indexes.length) unavailable()
  if (action === 'add' && source.fields?.length >= 512) throw new CliError(t('linkLimit'))
  console.error(id, safe(source.name), '->', targetId, safe(target.name))
  if (await ask(t(action === 'add' ? 'linkAdd' : 'linkRemove', indexes.length)) !== action)
    throw new CliError(t('cancel'))
  const fresh = resolve(await vault.list())
  if (fresh.source.revisionDate !== source.revisionDate || fresh.source.edit === false ||
      fresh.target.revisionDate !== target.revisionDate || linkKey(fresh.target) !== linkKey(target) ||
      indexes.some(i=>fresh.outgoing.get(i)!==fresh.target)) unavailable()
  const fields = action === 'add'
    ? addField(source.fields,structuredField('related',linkKey(target)))
    : source.fields.filter((_,i)=>!indexes.includes(i))
  await vault.save({...source,fields})
  console.log(t('linkDone'))
}
