// Offline parsers only. Never pass export files to a service or persist them.
import { parseCsv } from './import-csv.js'
import { parseOnePux } from './onepux.js'
import { preview } from './tools.js'

export const maxImportBytes = 32 * 1024 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true })
const reasons = { attachments: 'attachment', passkeys: 'passkey', unsupported: 'unknown', invalid: 'invalid' }

export async function readImport(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw Error('请选择可读取的导出文件')
  if (bytes.length > maxImportBytes) throw Error('导出文件过大')
  if (bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4) {
    try {
      return await parseOnePux(bytes)
    } catch {
      throw Error('无法读取 1PUX，请检查文件完整性并使用版本 3')
    }
  }
  if (bytes.length > 20_000_000) throw Error('导出文件过大')
  let text
  try {
    text = decoder.decode(bytes)
  } catch {
    throw Error('导出文件需要使用 UTF-8 编码')
  }
  if (text.trimStart().startsWith('{')) {
    let json
    try {
      json = JSON.parse(text)
    } catch {
      throw Error('JSON 格式无效')
    }
    if (!Array.isArray(json.items) || (json.encrypted !== undefined && json.encrypted !== false))
      throw Error('需要 Bitwarden 未加密的个人 JSON 导出文件')
    // The export cannot set our trusted preview metadata.
    return { source: 'Bitwarden JSON', items: json.items, folders: json.folders, skipped: {} }
  }
  try {
    const result = parseCsv(text)
    return { ...result, source: result.source + ' CSV' }
  } catch (e) {
    if (e.message === 'CSV limit exceeded') throw Error('CSV 超过导入限制')
    throw Error('无法识别导出格式，请检查 CSV 表头和引号')
  }
}

export function importPreview(data, current, options) {
  const plan = preview(data, current, options)
  for (const [key, count] of Object.entries(data.skipped)) {
    if (!Object.hasOwn(reasons, key) || !Number.isSafeInteger(count) || count < 0)
      throw Error('请选择可读取的导出文件')
    const reason = reasons[key]
    plan.reasons[reason] = (plan.reasons[reason] || 0) + count
    plan.unsupported += count
  }
  plan.source = data.source
  return plan
}
