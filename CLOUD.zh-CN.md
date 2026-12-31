# Cloudflare 测试部署

[English](CLOUD.md) · 简体中文

只用合成数据。此预览版会在你自己的 Cloudflare 账户创建一个可公开访问的 Worker，静态网页跟随 Worker 发布，密文存入一个 D1 数据库。使用 Free 计划时受账户共享的 [Workers 限额](https://developers.cloudflare.com/workers/platform/limits/) 和 [D1 限额](https://developers.cloudflare.com/d1/platform/pricing/) 约束。脚本不启用 R2、不购买域名、不改套餐。已有付费账户仍按原套餐计费。

## 准备与安装

需要 Node.js 24.2+ 和 PATH 中的 Wrangler 4.151.3 或更新版本。先在仓库根目录查看离线计划。

```sh
npm run deploy
```

确认账户和环境后执行安装。以下命令会真实创建或更新远端资源。

```sh
npm run deploy -- --apply
```

- 无账号先 [注册 Cloudflare](https://dash.cloudflare.com/sign-up)，在 Workers & Pages 中选择一个 workers.dev 子域名。
- 未登录时 Wrangler 会引导浏览器授权。远程终端可附加 `--device` 使用 [设备授权](https://developers.cloudflare.com/changelog/post/2026-08-04-wrangler-login-device-flow/)。
- 多账户按序号选择，也可附加 `--account 账户ID`。若环境已设置 API Token，Wrangler 可能优先使用它。操作前确认身份。
- 看到“服务已响应”后，打开该 HTTPS 地址，选择创建新密码库。在本地读取提示路径中 secrets.json 的 SETUP 字段填入初始化码。不要上传这个文件，也不要把 PEPPER 填入网页。第一个账户创建后，数据库限制阻止第二次创建。
- 网页仅允许连接当前服务。其他客户端使用相同的 HTTPS 根地址，不要附加 /api。

## 重试与维护

部署前脚本把随机实例名和密钥写入 `.local/cloud/<账户ID>/`，该目录被 Git 忽略。用安装版时在 `~/.local/share/keytomo/.local/cloud/<账户ID>/`。请加密备份整个目录并保持私有。PEPPER 参与登录验证，丢失或替换后可能无法登录。部署通过 Wrangler 的 [--secrets-file](https://developers.cloudflare.com/workers/wrangler/commands/workers/) 参数提交运行时密钥。主密码独立于部署密钥，不能通过此备份找回。

在同一份本地目录、相同账户下重跑安装命令，可继续中断的创建或更新现有部署。不要同时运行两个安装进程。脚本按持久化名称查找 D1，记录 UUID 后如发现数据库缺失或 ID 不符就停止。重复运行只执行幂等初始化 SQL，不提供旧版本数据迁移。全新目录需要先恢复部署状态，否则将创建另一套独立资源。若远端手工轮换了密钥，应先同步本地备份，避免重新部署时覆盖。

从 0.2.3 预览版开始，每次部署都会生成一个随机的公开标识 KEYTOMO_DEPLOY_ID。脚本从 HTTPS 的 /v1/info 连续两次读到本次标识、协议版本 1 和相同的注册状态才报告成功。探测最多发起 10 次，每次查询一次 D1 所有者状态。此标识只用于判断部署进度，不能验证发布者身份或证明所有地区均已更新。若提示版本未确认，先核对控制台中的部署状态和本地 wrangler.json 的标识，保留原部署目录。发布后另行使用 Android 真机验证过公网登录与同步，见[验证记录](docs/verification.md)。若探测失败，先检查 workers.dev 子域名、网络、D1 和 Worker 绑定。部署遇到其它错误，检查 Wrangler 的本地日志，避免外发凭据。弃用测试环境时，在 Cloudflare 控制台按 state.json 的 name 和 database 核对实例，先备份数据，再分别移除 Worker 和 D1。仅删除 Worker 不会删除数据库。

## 实时更新预览

默认部署模板含一个 SQLite Durable Object 类 VaultEvents，使用 WebSocket 休眠和定时器合并 750 毫秒内的更新。每次写入请求、通知、心跳和会话检查都可能消耗 [Durable Objects 免费额度](https://developers.cloudflare.com/durable-objects/platform/pricing/) 或 D1 额度。通知只包含用户 ID 和密码库修订时间，不发送条目。客户端仍需要主动拉取密文。当前只支持直连 /notifications/hub 的 SignalR JSON 或 MessagePack 握手，没有移动端后台推送，也不支持 negotiate。

不要启用带完整 URL 的请求日志。官方客户端可能通过查询参数传入短期访问令牌。连接过期、部署未绑定 EVENTS 或通知失败时，在客户端手动同步。全新部署如需关闭此预览，可在部署前从 scripts/cloud-config.json 移除 durable_objects 与 migrations。已有实例请保留迁移历史。

本地协议测试为 node --test test/notifications.test.mjs。官方扩展实时验证需要在 test/official-browser.mjs 的 Chrome for Testing 环境中额外将 WS_MODULE 指向已安装的 ws 包的 wrapper.mjs 绝对路径。该测试桥模拟 Durable Object 生命周期，仅用于合成数据。

## 管理当前实例

`keytomo server status` 读取当前地址的协议及初始化状态。`keytomo server doctor` 还会检查 API 与登录地址是否指向同一服务、未登录的同步请求是否被拒绝、响应是否禁止缓存。这两条命令不读取条目、不提交主密码，不需要 Cloudflare 登录。

开发分支的 `doctor` 对 `/v1/info`、`/api/config` 和匿名 `/api/sync` 检查 `Cache-Control: no-store` 指令。三个响应都没有部署标识头时只报告基础检查通过，兼容早期服务。只要任一接口提供标识头，就要求三个标识头与公开部署标识全部一致。缺少部分标识、值不一致或响应可被缓存时停止升级。请等部署完成，检查代理配置并重新运行诊断。标识一致仅反映本轮访问的接口，不能证明所有节点已切换或账户已经初始化。

```sh
keytomo server status
keytomo server doctor
keytomo server backup ./before-upgrade.json
keytomo server upgrade
```

升级前先安装所需版本的 CLI。升级会用**当前安装包**中的 Worker 和 SQL 更新已有服务，要求当前连接是由本机管理的 workers.dev 地址。CLI 检查账户、部署记录、D1 UUID 和主机，确认后才执行。数据库丢失或身份不一致会停止，不会创建新库，升级不会重新提交 PEPPER 或 SETUP。自定义域名用户需先用原始 workers.dev 地址连接。

开发分支修复了 0.6.0 预览版的一处兼容问题。部分离线新建条目保留了带毫秒的修订时间，官方 CLI 回传整秒时间会收到 409。应用新版数据库迁移后，只有带原始创建回执、修订时间仍保留创建时非零毫秒的活动条目会推进到下一整秒，包括同秒内连续修改的记录。创建时间和加密内容保持原样。升级后请先用官方客户端重新同步再编辑，不要删除并重建条目。重复使用旧安装包升级不会带来此修复。

`keytomo server backup` 和 `keytomo server restore` 是个人条目加密备份与恢复的兼容入口。它们不会复制主密码、会话或部署密钥，也不替代 D1 整库备份。为新库恢复时，请先用 setup 明确连接新库，再运行 `keytomo server restore ./before-upgrade.json` 查看待恢复数量并确认。部署状态目录需另行加密保管。

## 已有服务使用自定义域名

先在 Cloudflare 将专用的 HTTPS 主机名绑定到原密码库 Worker，保留原 workers.dev 入口。不要让公开官网与密码库共用一个主机名。验证两个地址的 /v1/info 返回相同的 deployment 和 registration，确认新地址证书有效后，再将完整的 HTTPS 根地址写入本机对应 state.json 的可选字段 `publicOrigin`。例如 `https://vault.example.org`，不要附加路径、端口或尾部斜杠。保留原有的 origin、account、name、database 和密钥文件。

升级仍以保存的 workers.dev 地址和数据库 ID 为准，配置中保留自定义域名，并分别核对两个入口的新部署标识。请勿把未绑定的陌生域名填入本地部署记录。切换浏览器来源后需要重新登录，原地址的离线快照不会自动迁移。旧客户端仍可连接原地址。

## 部署完成前的检查

开发分支的安装程序会在两分钟的检查窗口内等待新域名就绪，连续验证两次公开部署标识与初始化状态，还会分别匿名读取兼容同步和条目版本路径。两条受保护路径都必须返回 401 和本轮公开标识。检查不发送用户密码、会话或初始化码。旧标识、404、意外的匿名成功或服务错误都会中断这轮确认。

检查通过只说明本次请求命中的入口已就绪。升级期间出现不同结果时，先确认服务器地址、D1 和部署状态，再用只读请求核对。不要因超时或 404 自动重发写入，更不要新建同名资料库覆盖旧库。

### 浏览器能打开，但监控脚本收到 403

先检查错误页是否明确标有 Cloudflare 1010。这个错误与请求的浏览器标识有关，详见 [Cloudflare 的 1010 说明](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/)。仅凭一个 403 无法判断密码或部署是否有问题。

使用脚本检查自己部署的服务时，让请求如实标明应用名称和版本。下面的 Python 示例只读取公开的协议版本。替换示例根地址即可，不需要邮箱、主密码、初始化码或会话。

```python
import json
from urllib.request import Request, urlopen

origin = "https://vault.example.org"
request = Request(
    origin + "/v1/info",
    headers={"User-Agent": "KeyTomo-Deployment-Check/0.4.1 (+https://keytomo.leeguoo.com/)"},
)
with urlopen(request, timeout=10) as response:
    print(response.status, json.load(response)["protocol"])
```

如果应用标识仍被拒绝，请核对域名和 Cloudflare 安全事件。不要把登录凭据放在请求地址或 User-Agent 中。识别客户端后成功读取协议版本，只证明本次公开接口请求可用，完整验证仍需使用 `keytomo server doctor` 和隔离测试库。

## 启用分享验证码

可选功能，默认关闭。先在 Cloudflare 为目标账户配置 Email Sending 和已验证的发件域名。[Cloudflare 发信说明](https://developers.cloudflare.com/email-service/get-started/send-emails/)指出，Workers Free 只能发送到本账户已验证的目的地址。不要把它当作免费向任意邮箱发信的服务。请先核对自己的收件范围和[计费规则](https://developers.cloudflare.com/email-service/)。普通分享和指定浏览器分享不依赖发信能力。

在受信的部署目录中使用配套版本的部署脚本。新建时可加 `--share-from`。已有部署先备份数据库和本机部署记录，核对原有 workers.dev 地址与 D1 UUID。以下命令会实际更新指定 Worker 和 D1。

```sh
node scripts/deploy.mjs --apply --account "$ACCOUNT_ID" \
  --upgrade-origin "$WORKERS_DEV_ORIGIN" --database "$D1_UUID" \
  --share-from "$VERIFIED_SENDER"
```

部署会添加 `SHARE_MAIL` 发信绑定和 `SHARE_FROM` 发件地址，不自动购买套餐、设置域名或验证收件人。探测成功后才把发件地址保存为后续升级默认值。若部署中断且 state.json 含 mailChangePending，先查看线上绑定和部署标识。本机仍使用上次已确认的配置。不要手工把未确认的地址当成已启用。

关闭前先撤销仍有效的邮箱分享。使用相同的升级命令，将 `--share-from "$VERIFIED_SENDER"` 换成 `--disable-share-mail`。邮件通道关闭后无法用已有验证码领取。重新开启不会自动撤销原链接。

每份邮箱分享多保存一条记录，每次成功申请最多触发一封邮件。按每月 100 份分享、每份申请 2 次、领取 1 次估算，最多 200 封邮件。申请与提交验证码各增加一次 Worker 请求和条件写入，另有创建、清理、扣次和失败处理开销。实际用量与限流、重试和领取次数有关。请使用[隔离测试](docs/shares.md#指定邮箱领取开发分支)，勿把真实收件地址写入测试代码。

### 首次部署就绪检查

开发分支在尚未建库时，额外对建库和登录路由分别执行两轮匿名 GET。两轮都必须来自本次部署并按预期拒绝无凭据请求。对于尚未初始化的 workers.dev 地址，最后一轮复查安排在探测开始至少 60 秒后，总等待窗口仍为两分钟。已有密码库升级不增加此等待。正常情况下比原检查多四次只读请求，不会提交登录资料、消耗初始化码或重试写入。旧库升级保留原来的检查。检查通过不保证所有网络位置均已完成切换。若建库请求返回 404 或连接中断，请先查询 `keytomo server status`，确认原服务是否已初始化，再决定是否重新操作。保留现有部署状态与密钥。
