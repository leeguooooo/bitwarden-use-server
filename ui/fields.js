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
