// Only trusted in-memory archive rows carry binary content. No JSON field
// can grant attachment access or cause a path lookup.
const stored=new WeakMap()
const none=Object.freeze([])
function validate(name,bytes) {
  if (typeof name!=='string' || !name || name!==name.trim() || name.startsWith('.') ||
      /[\p{Cc}\p{Cf}\\/:]/u.test(name) || new TextEncoder().encode(name).length>255 ||
      !(bytes instanceof Uint8Array) || bytes.length>1024*1024) throw Error('Invalid document')
  return Object.freeze({name,bytes})
}
export function attachDocument(item,name,bytes) {
  if (item?.type!==2 || stored.has(item)) throw Error('Invalid document')
  stored.set(item,{document:validate(name,bytes),attachments:none})
}
export function attachFiles(item,files) {
  if (!item || stored.get(item)?.attachments.length || !files.length) throw Error('Invalid attachments')
  stored.set(item,{document:stored.get(item)?.document,
    attachments:Object.freeze(files.map(({name,bytes})=>validate(name,bytes)))})
}
export function transferFiles(source,target) {
  if (stored.has(target)) throw Error('Invalid attachments')
  if (stored.has(source)) stored.set(target,stored.get(source))
}
export const documentFor=item=>stored.get(item)?.document
export const attachmentsFor=item=>stored.get(item)?.attachments || none
export const filesFor=item=>documentFor(item)?[documentFor(item),...attachmentsFor(item)]:attachmentsFor(item)
