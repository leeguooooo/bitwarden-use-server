import { closeSync, constants, fstatSync, openSync, readSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { CliError } from './language.mjs'

const uuid = (s) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s)
const limit = 1024 * 1024

export function validAttachmentArgs([action, item, file, output, ...extra]) {
  if (!uuid(item) || extra.length) return false
  if (action === 'list') return file === undefined
  if (action === 'upload') return !!file && output === undefined
  if (!uuid(file)) return false
  if (action === 'download') return !!output
  return action === 'remove' && output === undefined
}

// Bound the actual read even if the file grows after fstat. Never follow a
// symlink or block awaiting a writer on a named pipe.
function readSource(path, t) {
  if (!constants.O_NOFOLLOW || !constants.O_NONBLOCK) throw new CliError(t('attachmentInput'))
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > limit) throw new CliError(t('attachmentInput'))
    const data = new Uint8Array(stat.size + 1)
    let offset = 0
    try {
      while (offset < data.length) {
        const count = readSync(fd, data, offset, data.length - offset)
        if (!count) break
        offset += count
      }
      if (offset !== stat.size) throw new CliError(t('attachmentInput'))
      return new File([data.subarray(0, offset)], basename(path))
    } finally {
      data.fill(0)
    }
  } finally {
    closeSync(fd)
  }
}

export async function attachment(args, items, store, { ask, safe, t }) {
  if (!validAttachmentArgs(args)) throw new CliError(t('invalid'))
  const [action, id, arg, output] = args
  const item = items.find((entry) => entry.id === id)
  if (!item) throw new CliError(t('missingAttachment'))
  const files = item.attachments ?? []
  if (action === 'list') {
    for (const file of files) console.log(safe(file.id), safe(file.fileName))
    if (!files.length) console.log(t('noAttachments'))
    return
  }
  if (action === 'upload') {
    const source = readSource(arg, t)
    const result = await store.upload(item, source)
    console.log(t('uploaded', safe(result.id)))
    return
  }
  const file = files.find((entry) => entry.id === arg)
  if (!file) throw new CliError(t('missingAttachment'))
  if (action === 'remove') {
    console.error(safe(item.name), safe(file.fileName), safe(file.id))
    if ((await ask(t('confirmFileRemoval'))) !== 'remove') throw new CliError(t('cancel'))
    await store.removeAttachment(item, file)
    console.log(t('attachmentRemoved'))
    return
  }
  // The user chooses the entire output path. Never derive it from remote metadata.
  const bytes = await store.download(item, file)
  try {
    writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 })
  } finally {
    bytes.fill(0)
  }
  console.log(t('downloaded'))
}
