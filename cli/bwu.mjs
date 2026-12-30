#!/usr/bin/env node
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { fork, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { totp } from '../ui/totp.js'
import { review } from '../ui/review.js'
import { createBackup, previewBackup, restoreBackup } from '../ui/backup.js'
import { Vault, endpoint } from '../ui/client.js'
import { password, search, preview, migrate } from '../ui/tools.js'
const home = join(homedir(), '.bwu-next')
const profile = join(home, 'profile.json')
const [cmd = 'help', ...args] = process.argv.slice(2)
let rl,
  muted = false,
  vault
const safe = (text) =>
  String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
async function ask(label, secret = false) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw Error('请在交互式终端输入，禁止通过参数传入主密码')
  rl ??= createInterface({
    input: process.stdin,
    terminal: true,
    historySize: 0,
    output: new Writable({
      write(chunk, encoding, done) {
        if (!muted) process.stderr.write(chunk)
        done()
      },
    }),
  })
  process.stderr.write(label + ' ')
  muted = secret
  try {
    return await rl.question('')
  } finally {
    muted = false
    if (secret) process.stderr.write('\n')
  }
}
function deploy() {
  rl?.close()
  rl = null
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(new URL('../scripts/deploy.mjs', import.meta.url)), ['--apply'], {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
    })
    let result
    child.on('message', (data) => {
      if (data.origin) result = data
    })
    child.on('error', reject)
    child.on('exit', (code) =>
      code === 0 && result ? resolve(result) : reject(Error('部署未完成，请检查部署提示后重试')),
    )
  })
}
async function setup() {
  console.error(
    '开发预览，仅用于测试。\n1  连接已有一串（KeyTomo）服务\n2  在个人 Cloudflare 账户创建\n3  配置现有 Bitwarden 或 Vaultwarden（使用已安装的 bwu）',
  )
  const mode = await ask('选择 1 / 2 / 3')
  if (!['1', '2', '3'].includes(mode)) throw Error('已取消')
  if (mode === '3') {
    const where = await ask('美区输入 us，欧区输入 eu，自建输入完整 HTTPS 地址')
    const origin = where === 'us' ? null : where === 'eu' ? 'https://api.bitwarden.eu' : endpoint(where)
    const email = (await ask('邮箱')).trim()
    if (!email.includes('@')) throw Error('邮箱无效')
    const name = 'bwu-' + crypto.randomUUID().slice(0, 12)
    for (const [k, v] of Object.entries({ email, base_url: origin })) {
      if (!v) continue
      const r = spawnSync('bitwarden-use', ['config', 'set', k, v], {
        stdio: 'inherit',
        env: { ...process.env, RBW_PROFILE: name },
      })
      if (r.status !== 0) throw Error('需要先安装 bitwarden-use')
    }
    console.log('新建独立配置。请在当前 shell 使用：\nexport RBW_PROFILE=' + name + '\nbwu login\nbwu sync')
    return
  }
  if (
    mode === '2' &&
    (await ask('会在所选 Cloudflare 账户创建或更新公网测试服务。输入 deploy 继续')) !== 'deploy'
  )
    throw Error('已取消')
  const deployed = mode === '2' ? await deploy() : null
  const origin = endpoint(deployed?.origin || (await ask('服务根地址')))
  vault = new Vault(origin)
  const info = await vault.request('/v1/info')
  if (info.protocol !== 1) throw Error('服务协议不匹配')
  const email = (await ask('邮箱')).trim().toLowerCase()
  const code = info.registration ? deployed?.setup || (await ask('一次性初始化码', true)) : null
  const pass = await ask('主密码', true)
  if (info.registration) {
    if (pass !== (await ask('再输入一次主密码', true))) throw Error('主密码不一致')
    await vault.setup(email, pass, code)
  }
  await vault.unlock(email, pass)
  const count = (await vault.list()).length
  mkdirSync(home, { mode: 0o700, recursive: true })
  const temp = profile + '.' + crypto.randomUUID()
  writeFileSync(temp, JSON.stringify({ origin, email }), { mode: 0o600, flag: 'wx' })
  renameSync(temp, profile)
  console.log('已连接 ' + origin + '，共 ' + count + ' 条。仅保存地址和邮箱。')
}
async function main() {
  if (cmd === 'setup') return setup()
  if (cmd === 'generate') {
    console.log(password())
    return
  }
  if (cmd === 'logout') {
    unlinkSync(profile)
    return
  }
  if (
    ![
      'login',
      'unlock',
      'sync',
      'list',
      'ls',
      'search',
      'get',
      'add',
      'code',
      'review',
      'backup',
      'restore',
      'import',
      'remove',
    ].includes(cmd)
  ) {
    console.log(
      './bin/keytomo setup | login | unlock | sync | list | search <文字> | get <名称或 ID> [--reveal] | code <名称或 ID> | review | add | import <JSON> [--map-folders] | backup <文件> | restore <文件> | remove <ID> | generate | logout\n每次操作单独解锁，退出即锁定。',
    )
    return
  }
  let config
  try {
    config = JSON.parse(readFileSync(profile, 'utf8'))
  } catch {
    throw Error('请先运行 ./bin/keytomo setup')
  }
  vault = new Vault(config.origin)
  console.error(safe(config.email) + ' · ' + vault.origin)
  await vault.unlock(config.email, await ask('主密码', true))
  const items = await vault.list()
  if (['login', 'unlock', 'sync'].includes(cmd)) {
    console.log('同步完成，共 ' + items.length + ' 条')
    return
  }
  if (['search', 'list', 'ls'].includes(cmd)) {
    for (const i of search(items, args.join(' '))) console.log(i.id, safe(i.name), safe(i.login?.username))
    return
  }
  if (cmd === 'review') {
    const report = review(items)
    for (const i of items) {
      const warnings = [
        report.reused.has(i.id) ? '重复密码' : '',
        report.short.has(i.id) ? '少于 12 位' : '',
      ].filter(Boolean)
      if (warnings.length) console.log(i.id, safe(i.name), warnings.join(' · '))
    }
    console.log('复用', report.reused.size, '条，少于 12 位', report.short.size, '条')
    return
  }
  if (cmd === 'get' || cmd === 'code') {
    const found = items.filter((i) => i.id === args[0] || i.name === args[0])
    if (found.length !== 1) throw Error('没有唯一匹配，请指定 ID')
    if (cmd === 'code') {
      console.log((await totp(found[0].login?.totp)).code)
      return
    }
    const value = found[0].login?.password
    if (!value) throw Error('该条目无登录密码')
    console.log(args.slice(1).includes('--reveal') ? value : '[redacted]')
    return
  }
  if (cmd === 'add') {
    const name = await ask('名称'),
      uri = await ask('网址'),
      username = await ask('账号')
    const value = (await ask('密码（留空自动生成）', true)) || password()
    const item = await vault.save({
      type: 1,
      name,
      login: { username, password: value, uris: uri ? [{ uri, match: 1 }] : [] },
    })
    console.log(item.id)
  }
  if (cmd === 'backup') {
    if (!args[0]) throw Error('请指定新的备份文件路径')
    const secret = await ask('独立备份密码', true)
    if (secret !== (await ask('确认备份密码', true))) throw Error('备份密码不一致')
    const payload = await createBackup(items, secret)
    writeFileSync(args[0], payload, { mode: 0o600, flag: 'wx' })
    console.log('已备份', items.length, '条')
    return
  }
  if (cmd === 'restore') {
    if (!args[0]) throw Error('请指定加密备份文件路径')
    const data = readFileSync(args[0], 'utf8')
    const plan = await previewBackup(data, await ask('备份密码', true), items)
    console.log('备份共', plan.total, '条，重复', plan.duplicates, '条，待恢复', plan.items.length, '条')
    if (plan.items.length && (await ask('输入 restore 确认新增')) === 'restore')
      console.log('已恢复并核验', await restoreBackup(vault, plan), '条')
    return
  }
  if (cmd === 'import') {
    let input
    try {
      input = JSON.parse(readFileSync(args[0], 'utf8'))
    } catch {
      throw Error('需要本地 Bitwarden JSON 文件')
    }
    const plan = preview(input, items, { folderMode: args.includes('--map-folders') ? 'field' : 'skip' })
    console.log(
      '拟导入 ' +
        plan.items.length +
        ' 条，疑似重复 ' +
        plan.duplicates +
        ' 条，暂不支持 ' +
        plan.unsupported +
        ' 条',
    )
    if (plan.items.length && (await ask('输入 import 确认')) === 'import')
      console.log('已导入', await migrate(vault, plan))
  }
  if (cmd === 'remove') {
    const item = items.find((i) => i.id === args[0])
    if (!item) throw Error('需要准确 ID')
    if ((await ask('永久删除 ' + safe(item.name) + '？输入 delete 确认')) === 'delete')
      await vault.remove(item)
  }
}
try {
  await main()
} catch (e) {
  console.error(safe(e.message))
  process.exitCode = 1
} finally {
  rl?.close()
  await vault?.lock()
}
