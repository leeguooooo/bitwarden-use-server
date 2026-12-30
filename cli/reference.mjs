import { randomBytes } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs'
import tty from 'node:tty'
import { CliError } from './language.mjs'

const maxTemplate = 64 * 1024
const maxResult = 1024 * 1024
const maxRefs = 64
const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
const reference = /^kt:\/\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/(password|username|notes|field\/((?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})+))$/

function parse(input) {
  if (typeof input !== 'string' || input.length > 1600) throw Error()
  const match = reference.exec(input)
  if (!match) throw Error()
  const [, id, key, encoded] = match
  if (!encoded) return { id, key }
  const name = decodeURIComponent(encoded)
  if (!name.trim() || Buffer.byteLength(name) > 512 || controls.test(name)) throw Error()
  return { id, key: 'field', name }
}

export function validReferenceArgs(command, args) {
  if (!Array.isArray(args) || !(args.length === 1 || (args.length === 2 && args[1] === '--reveal')))
    return false
  if (command === 'inject') {
    const path = args[0]
    return typeof path === 'string' && !!path && !path.startsWith('-') && !controls.test(path) &&
      !/^(?:[a-z][a-z0-9+.-]*:\/\/|[/\\]{2})/i.test(path)
  }
  if (command !== 'read') return false
  try {
    parse(args[0])
    return true
  } catch {
    return false
  }
}

// Read one bounded, immutable snapshot. Never reopen an approved path, follow
// a final symlink or block on a FIFO. No stdin or environment substitution.
function templateFile(path) {
  if (!constants.O_NOFOLLOW || !constants.O_NONBLOCK) throw Error()
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  let bytes
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || !stat.size || stat.size > maxTemplate) throw Error()
    bytes = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const size = readSync(fd, bytes, offset, bytes.length - offset)
      if (!size) break
      offset += size
    }
    if (offset !== stat.size) throw Error()
    const text = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true }).decode(bytes.subarray(0,offset))
    if (text.includes('\0')) throw Error()
    return text
  } finally {
    bytes?.fill(0)
    closeSync(fd)
  }
}

// Parse delimiters before looking up any values. Literal text and resolved
// fields are emitted once, with no evaluation or second substitution pass.
function templateParts(text) {
  const parts = []
  let start = -1, offset = 0, count = 0
  for (const match of text.matchAll(/{{|}}/g)) {
    if (match[0] === '{{') {
      if (start !== -1 || ++count > maxRefs) throw Error()
      const literal = text.slice(offset, match.index)
      if (/kt:\/\//i.test(literal)) throw Error()
      parts.push(literal)
      start = match.index + 2
    } else {
      if (start === -1 || match.index - start > 1602) throw Error()
      const ref = text.slice(start, match.index).replace(/^[ \t]+|[ \t]+$/g, '')
      parts.push(parse(ref))
      start = -1
      offset = match.index + 2
    }
  }
  const tail = text.slice(offset)
  if (start !== -1 || !count || /kt:\/\//i.test(tail)) throw Error()
  parts.push(tail)
  return parts
}

function select(items, ref) {
  const matches = items.filter(row => row?.id === ref.id)
  const [row] = matches
  if (matches.length !== 1 || ![1,2,3,4,5].includes(row.type) || row.organizationId != null ||
      row.deletedDate != null || (row.reprompt != null && row.reprompt !== 0) ||
      (row.viewPassword != null && row.viewPassword !== true) ||
      (row.collectionIds != null && (!Array.isArray(row.collectionIds) || row.collectionIds.length))) throw Error()
  let value, field = ref.key
  if (field === 'field') {
    if (!Array.isArray(row.fields)) throw Error()
    const target = ref.name.normalize('NFC')
    const indexes = row.fields.flatMap((f, i) =>
      typeof f?.name === 'string' && f.name.normalize('NFC') === target ? [i] : [])
    if (indexes.length !== 1) throw Error()
    const f = row.fields[indexes[0]]
    if (f.linkedId != null || ![0,1,2].includes(f.type) ||
        (f.type === 2 && f.value !== 'false' && f.value !== 'true')) throw Error()
    value = f.value
    // Use a one-based field position in the approval, never a label from the
    // vault or arbitrary text supplied inside the template.
    field = 'field[' + (indexes[0] + 1) + ']'
  } else if (field === 'notes') {
    value = row.notes
  } else if (row.type === 1) {
    value = row.login?.[field]
  }
  if (typeof value !== 'string' || !value || value.includes('\0') || !value.isWellFormed()) throw Error()
  return { value, selector: ref.id + '/' + field }
}

function resolve(parts, items, reveal) {
  const selectors = []
  let size = 0
  const output = parts.map(part => {
    let text = part
    if (typeof part !== 'string') {
      const {value, selector} = select(items, part)
      selectors.push(selector)
      text = value
    }
    size += Buffer.byteLength(text)
    if (size > maxResult) throw Error()
    return text
  })
  if (!reveal) return { selectors }
  const unsafe = controls.test(output.join('').replace(/\r\n|[\n\t]/g, ''))
  const bytes = Buffer.alloc(size)
  let offset = 0
  for (const part of output) offset += bytes.write(part, offset)
  return { selectors, unsafe, bytes }
}

function writeOnce(bytes, stream) {
  return new Promise((resolve, reject) => {
    // A failed write can signal both the callback and an error event.
    const fail = () => reject(Error())
    stream.once('error', fail)
    try {
      stream.write(bytes, error => {
        if (error) return fail()
        stream.off('error', fail)
        resolve()
      })
    } catch {
      stream.off('error', fail)
      fail()
    }
  })
}

async function approve(plan, ask, t) {
  const terminal = tty.isatty(1)
  if (terminal && plan.unsafe) throw new CliError(t('referenceUnsafe'))
  const destination = t(terminal ? 'referenceTerminal' : 'referenceRedirect')
  const nonce = randomBytes(4).toString('hex')
  const prompt = t('referenceConfirm', plan.selectors.join('\n'), destination, nonce)
  const stop = new AbortController()
  const deadline = Date.now() + 60000
  let timer
  try {
    const expired = new Promise(resolve => {
      timer = setTimeout(() => {
        plan.bytes.fill(0)
        stop.abort()
        resolve(null)
      }, 60000)
    })
    const answer = await Promise.race([ask(prompt, true, stop.signal), expired])
    if (answer !== nonce || stop.signal.aborted || Date.now() >= deadline ||
        !tty.isatty(0) || !tty.isatty(2) || tty.isatty(1) !== terminal) throw Error()
  } catch {
    throw new CliError(t('cancel'))
  } finally {
    clearTimeout(timer)
  }
}

export async function referenceCommand(command, args, vault, { ask, t, stdout = process.stdout }) {
  if (!validReferenceArgs(command, args)) throw new CliError(t('invalid'))
  let parts
  try {
    parts = command === 'read' ? [parse(args[0])] : templateParts(templateFile(args[0]))
  } catch {
    throw new CliError(t('referenceTemplate'))
  }
  const reveal = args[1] === '--reveal'
  if (reveal && (!tty.isatty(0) || !tty.isatty(2))) throw new CliError(t('tty'))
  let plan
  try {
    try {
      plan = resolve(parts, await vault.list(), reveal)
    } catch {
      throw new CliError(t('referenceUnavailable'))
    } finally {
      parts.length = 0
      try {
        await vault.lock()
      } catch {
        throw new CliError(t('referenceUnavailable'))
      }
    }
    if (!reveal) {
      console.error(t('referenceChecked', plan.selectors.length))
      return
    }
    await approve(plan, ask, t)
    try {
      await writeOnce(plan.bytes, stdout)
    } catch {
      throw new CliError(t('referenceOutput'))
    }
  } finally {
    plan?.bytes?.fill(0)
  }
}
