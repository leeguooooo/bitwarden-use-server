// Bitwarden custom fields are an ordered array. Names need not be unique.
// Keep boolean values as strings so the vault codec encrypts them like text.
const encoder = new TextEncoder()
const allowed = new Set(['type', 'name', 'value'])
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string' && !/[\uD800-\uDFFF]/u.test(value)
const booleanString = (value) => value === 'true' || value === 'false'

function invalid() {
  throw new RangeError('Invalid custom field operation')
}

export function editableField(field) {
  if (!record(field) || field.linkedId != null || ![0, 1, 2].includes(field.type)) return false
  if (field.name != null && !text(field.name)) return false
  return field.type === 2 ? booleanString(field.value) : field.value == null || text(field.value)
}

function copy(fields) {
  if (fields == null) return []
  if (!Array.isArray(fields)) invalid()
  return structuredClone(fields)
}

function at(fields, index) {
  if (!Number.isInteger(index) || index < 0 || index >= fields.length || !editableField(fields[index]))
    invalid()
  return fields[index]
}

function update(original, patch) {
  if (!record(patch) || Object.keys(patch).some((key) => !allowed.has(key))) invalid()
  // Only edit known keys. Preserve existing transport metadata, including
  // linkedId: null, without accepting new transport properties from controls.
  const result = { ...original, ...patch }
  const { type, name, value } = result
  if (!text(name) || !name.trim() || encoder.encode(name).length > 512) invalid()
  if (type === 2) {
    if (typeof value === 'boolean') result.value = String(value)
    else if (!booleanString(value)) invalid()
  } else if (type === 0 || type === 1) {
    if (!text(value) && !(original && !Object.hasOwn(patch, 'value') && value == null)) invalid()
  } else invalid()
  return result
}

export function addField(fields, field) {
  const next = copy(fields)
  if (next.length >= 512) invalid()
  next.push(update(null, field))
  return next
}

export function editField(fields, index, patch) {
  const next = copy(fields)
  next[index] = update(at(next, index), patch)
  return next
}

export function moveField(fields, index, direction) {
  if (direction !== -1 && direction !== 1) invalid()
  const next = copy(fields)
  const current = at(next, index)
  const target = index + direction
  next[index] = at(next, target)
  next[target] = current
  return next
}

export function removeField(fields, index) {
  const next = copy(fields)
  at(next, index)
  next.splice(index, 1)
  return next
}

// Reserved text fields remain encrypted with the rest of a Bitwarden item.
// Never interpret hidden, linked or malformed data as UI instructions.
const types = {section:'KeyTomo Section', related:'KeyTomo Related', anchor:'KeyTomo Link ID'}
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const prefix = 'kt:v1:'
export function structure(field) {
  if (field?.type !== 0 || field.linkedId != null || typeof field.value !== 'string' ||
      !field.value.startsWith(prefix)) return null
  const value = field.value.slice(prefix.length)
  if (field.name === types.section && value && value.length <= 120 &&
      value === value.trim() && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) return {kind:'section', value}
  if (!uuid.test(value)) return null
  if (field.name === types.related) return {kind:'related', value}
  if (field.name === types.anchor) return {kind:'anchor', value}
  return null
}
export function structuredField(kind, value) {
  const field = {type:0, name:types[kind], value:prefix + value}
  if (structure(field)?.kind !== kind) invalid()
  return field
}
export function references(items) {
  const refs = new Set()
  for (const item of items) {
    if (!Array.isArray(item?.fields)) continue
    for (const field of item.fields) {
      const meta = structure(field)
      if (meta?.kind === 'related') refs.add(meta.value)
    }
  }
  return refs
}
export function itemLinks(items, currentId) {
  const targets = new Map()
  for (const item of items) {
    if (typeof item?.id !== 'string' || !uuid.test(item.id) || (item.fields != null && !Array.isArray(item.fields))) continue
    const ids = (item.fields || []).map(structure).filter(meta => meta?.kind === 'anchor')
    const allowed = item.id !== currentId && !item.deletedDate &&
      !item.reprompt && item.organizationId == null && item.viewPassword !== false
    const keys = new Set([item.id,...ids.map(meta => meta.value)])
    for (const key of keys)
      targets.set(key, !allowed || targets.has(key) ? null : item)
  }
  return targets
}

export function linkKey(item) {
  const alias = (item.fields || []).map(structure).find(meta => meta?.kind === 'anchor')
  return alias?.value ?? item.id
}

// Build on sync and discard on lock. An inbound notice never grants access or
// reveals the contents of an archived, protected or ambiguous source.
export function linkGraph(items) {
  const targets = itemLinks(items)
  const incoming = new Map()
  for (const item of items) {
    if (!item || targets.get(item.id) !== item) continue
    for (const key of references([item])) {
      const target = targets.get(key)
      if (!target || target === item) continue
      if (!incoming.has(target)) incoming.set(target, new Set())
      incoming.get(target).add(item)
    }
  }
  return {targets, incoming}
}
