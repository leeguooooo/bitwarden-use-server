import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CliError } from './language.mjs'
import { endpoint } from '../ui/client.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const tr = {
  en: [
    'Service unavailable or incompatible',
    'Setup pending',
    'Initialized',
    'Missing or ambiguous local deployment record. Restore it before upgrading.',
    'Upgrade this Worker and its D1 schema? Back up first. Type upgrade to confirm',
    'Upgrade complete',
    'Canceled',
    'Health checks passed for basic connectivity. The server did not provide deployment IDs on all responses.',
    'Health checks passed. The deployment ID matches across all three endpoints.',
    'Deployment IDs are missing or inconsistent. Wait for rollout to finish and check again before upgrading.',
    'A response lacks no-store. Check your proxy and cache settings before upgrading.',
  ],
  zh: [
    '服务不可用或协议不兼容',
    '等待初始化',
    '已初始化',
    '本地部署记录缺失或不唯一，请先恢复部署记录',
    '将升级此 Worker 和 D1 表结构，请先备份。输入 upgrade 确认',
    '升级完成',
    '已取消',
    '基础服务检查通过，无法核对各接口的部署标识。',
    '服务检查通过，三个接口的部署标识一致。',
    '部署标识缺失或不一致。请等待部署完成，重新检查后再升级。',
    '部分响应缺少 no-store。请先检查代理和缓存配置再升级。',
  ],
  ja: [
    'サービスに接続できないか互換性がありません',
    '初期設定待ち',
    '初期設定済み',
    'ローカルのデプロイ情報がないか、一意ではありません。復元してください。',
    'Worker と D1 を更新します。バックアップ後、upgrade と入力してください',
    '更新しました',
    'キャンセルしました',
    '基本機能は正常に動作しています。デプロイ ID の一致は確認できません。',
    '正常に動作しています。3 つのエンドポイントのデプロイ ID が一致しました。',
    'デプロイ ID が一部欠落しているか一致しません。デプロイ完了後にもう一度確認してください。',
    'no-store がない応答があります。更新前にプロキシとキャッシュ設定を確認してください。',
  ],
}
export function deployment(origin, base = root) {
  const dir = join(base, '.local', 'cloud')
  const worker = /^https:\/\/bwu-[a-f0-9]{16}\.[a-z0-9-]+\.workers\.dev$/
  const matches = []
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-f0-9]{32}$/.test(entry.name)) continue
      const file = join(dir, entry.name, 'state.json')
      const state = JSON.parse(readFileSync(file, 'utf8'))
      const canonical = state.origin || origin
      if (
        state.account === entry.name &&
        worker.test(canonical) &&
        state.name === new URL(canonical).hostname.split('.')[0] &&
        state.database &&
        (canonical === origin || (state.publicOrigin === origin && origin.startsWith('https://') && !worker.test(origin)))
      ) {
        matches.push({ account: state.account, name: state.name, database: state.database, origin: canonical })
      }
    }
  } catch {
    return
  }
  return matches.length === 1 ? matches[0] : undefined
}

export async function serverCommand(
  mode,
  origin,
  { lang, ask, deploy, base = root, request = fetch, print = console.log },
) {
  const labels = tr[lang] || tr.en
  origin = endpoint(origin)
  const requestPublic = (path) => request(origin + path, {
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  const inspect = async (full) => {
    let failure = labels[0]
    try {
      const status = await requestPublic('/v1/info')
      if (status.status !== 200) throw Error()
      const info = await status.json()
      let verified = false
      if (info.protocol !== 1 || typeof info.registration !== 'boolean') throw Error()
      if (full) {
        const settings = await requestPublic('/api/config')
        if (settings.status !== 200) throw Error()
        const config = await settings.json()
        if (
          config.environment?.api !== origin + '/api' ||
          config.environment?.identity !== origin + '/identity'
        )
          throw Error()
        const sync = await requestPublic('/api/sync')
        if (sync.status !== 401) throw Error()
        const responses = [status, settings, sync]
        const uncacheable = r => r.headers.get('cache-control')?.split(',').some(v => v.trim().toLowerCase() === 'no-store')
        if (!responses.every(uncacheable)) {
          failure = labels[10]
          throw Error()
        }
        const markers = responses.map(r => r.headers.get('x-keytomo-deployment'))
        if (markers.some(marker => marker !== null)) {
          if (typeof info.deployment !== 'string' || !/^[a-f0-9]{32}$/.test(info.deployment) ||
              !markers.every(marker => marker === info.deployment)) {
            failure = labels[9]
            throw Error()
          }
          verified = true
        }
      }
      print(origin + ' · ' + labels[info.registration ? 1 : 2])
      if (full) print(labels[verified ? 8 : 7])
      return info.registration
    } catch {
      throw new CliError(failure)
    }
  }
  if (mode === 'status' || mode === 'doctor') return inspect(mode === 'doctor')
  if (mode !== 'upgrade') throw new CliError(labels[0])
  const state = deployment(origin, base)
  if (!state) throw new CliError(labels[3])
  if (await inspect(true)) throw new CliError(labels[0])
  if ((await ask(labels[4])) !== 'upgrade') throw new CliError(labels[6])
  const result = await deploy([
    '--account',
    state.account,
    '--upgrade-origin',
    state.origin,
    '--database',
    state.database,
  ])
  if (result.origin !== state.origin || (await inspect(true))) throw new CliError(labels[0])
  print(labels[5])
}
