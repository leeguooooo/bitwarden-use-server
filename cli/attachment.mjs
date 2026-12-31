import { closeSync, constants, fstatSync, openSync, readSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { buildTemplate, templateFields } from '../ui/templates.js'
import { personalAccess } from '../ui/personal-access.js'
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
  if (!personalAccess(item)) throw new CliError(t('missingAttachment'))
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

export function validDocumentArgs(args) {
  return args[0]==='add' && typeof args[1]==='string' && !!args[1] && !args[1].startsWith('-') &&
    (args.length===2 || (args.length===4 && args[2]==='--folder' && uuid(args[3])))
}

// Pin the source bytes before confirmation. Use the single-transaction
// endpoint only; never fall back to creating an empty parent or retrying.
export async function createDocument(args, vault, {ask,t,lang}) {
  if (!validDocumentArgs(args)) throw new CliError(t('invalid'))
  const folderId=args[3] ?? null
  const active=vault.backupSession()
  if (!active()) throw new CliError(t('cancel'))
  const storage=vault.storage()
  if (folderId && !(await storage.folders()).some(row=>row.id===folderId))
    throw new CliError(t('missingFolder'))
  let file
  try { file=readSource(args[1],t) }
  catch { throw new CliError(t('attachmentInput')) }
  if (file.name!==file.name.trim() || /^[.]/.test(file.name) ||
      /[\\/:\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(file.name) || Buffer.byteLength(file.name)>255)
    throw new CliError(t('attachmentInput'))
  if (!active()) throw new CliError(t('cancel'))
  const name=(await ask(t('documentTitle'),true)).trim() || file.name
  if (!active()) throw new CliError(t('cancel'))
  const fields=templateFields('document',lang)
  fields[0].value=file.name
  let item
  try { item={...buildTemplate('document',{name,fields}),folderId} }
  catch { throw new CliError(t('invalid')) }
  if (await ask(t('documentConfirm',file.size))!=='add' || !active()) throw new CliError(t('cancel'))
  try {
    const row=await vault.saveDocument(item,file)
    if (!active() || !uuid(row?.id) || row.attachments?.length!==1 || !uuid(row.attachments[0].id)) throw Error()
    const saved=await vault.readCommitted(row)
    const attachment=saved.attachments?.[0]
    if (!active() || !personalAccess(saved) || saved.id!==row.id || saved.type!==2 || saved.name!==name ||
        (saved.folderId??null)!==folderId || saved.attachments?.length!==1 ||
        attachment.id!==row.attachments[0].id || attachment.fileName!==file.name ||
        saved.fields?.[0]?.value!==file.name || saved.fields[0].type!==1) throw Error()
    const bytes=await storage.download(saved,attachment)
    try {
      const original=new Uint8Array(await file.arrayBuffer())
      try {
        if (!active() || bytes.length!==original.length || !bytes.every((v,i)=>v===original[i])) throw Error()
      } finally { original.fill(0) }
    } finally { bytes.fill(0) }
    return {id:row.id,attachmentId:attachment.id}
  } catch { throw new CliError(t('documentCheck')) }
}
