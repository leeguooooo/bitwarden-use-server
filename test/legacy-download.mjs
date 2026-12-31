// Observe the isolated legacy client's two GETs. Never record an actual URL,
// HTTP headers, file path, credential, payload, or a subprocess error message.
import {lstatSync,readFileSync} from 'node:fs'

async function readBack(vault,entry,file,expected) {
  try {
    const current=(await vault.list()).find(row=>row.id===entry.id)
    const attachment=current?.attachments?.find(row=>row.id===file.id)
    if (!attachment) return 'missing'
    if (current.revisionDate!==entry.revisionDate || current.key!==entry.key ||
        attachment.key!==file.key || attachment.fileName!==file.fileName ||
        attachment.size!==file.size) return 'changed'
    const bytes=await vault.storage().download(current,attachment)
    try { return expected.equals(bytes)?'matched':'different' }
    finally { bytes.fill(0) }
  } catch { return 'unavailable' }
}

export async function verifyLegacyDownload(server,vault,entry,fileId,expected,output,bwu) {
  const file=entry.attachments.find(row=>row.id===fileId)
  if (!file || !Buffer.isBuffer(expected)) throw Error('Legacy download fixture not found')
  const observations={metadata:[],content:[]}
  function observe(req,res) {
    if (req.method!=='GET') return
    const path=req.url.split('?',1)[0]
    const events=path==='/api/ciphers/'+entry.id+'/attachment/'+fileId ? observations.metadata :
      path==='/api/download/'+fileId ? observations.content : null
    if (events) res.once('finish',()=>events.push(res.statusCode))
  }
  server.on('request',observe)
  let failure='cli'
  try {
    await bwu('attachment','download',entry.id,fileId,'--output',output)
    failure='permissions'
    const stat=lstatSync(output)
    if (!stat.isFile() || (stat.mode & 0o077)) throw Error()
    failure='bytes'
    if (stat.size!==expected.length) throw Error()
    const bytes=readFileSync(output)
    try { if (!expected.equals(bytes)) throw Error() }
    finally { bytes.fill(0) }
    return
  } catch(error) {
    if (failure==='cli' && error?.message?.includes('binary crypto unavailable')) failure='agent-binary'
  } finally {
    server.off('request',observe)
  }
  // Do not retry the legacy command. A separate client reads the same entry
  // to distinguish a stale record or bad bytes from a client-side failure.
  const status=await readBack(vault,entry,file,expected)
  throw Error('Legacy attachment failed '+JSON.stringify({
    failure,empty:expected.length===0,...observations,readBack:status,
  }))
}
