<p align="center"><img src="ui/mark.svg" alt="" width="82"></p>
<h1 align="center">一串 · KeyTomo</h1>
<p align="center">自己托管密码库，继续使用熟悉的 Bitwarden 客户端。</p>
<p align="center"><a href="https://keytomo.leeguoo.com/zh/">官网</a> · <a href="#五分钟试用">本机试用</a> · <a href="CLOUD.md">Cloudflare 部署</a> · <a href="MIGRATION.md">迁移</a> · <a href="BACKUP.md">备份恢复</a> · <a href="SECURITY.md">安全边界</a> · <a href="README.en.md">English</a> · <a href="README.ja.md">日本語</a></p>

一串（KeyTomo，日文名「キートモ」）是给个人使用的密码管理器。你可以在自己的 Cloudflare 账户中运行服务，打开网页管理条目，在浏览器里选择要填入的账号，也可以在终端用 `bwu` 查找密码。它们和兼容的 Bitwarden 客户端读写同一个库。

> [!WARNING]
> 当前为开发预览版。尚未经过独立安全审计，请只用测试数据，保留原密码库。每个部署只支持一位所有者。

![KeyTomo 网页版，使用虚构账号演示搜索、密码检查和登录项管理](docs/vault.png)

[解锁页](docs/auth.png) · [手机列表](docs/mobile.png) · [手机详情](docs/detail.png)

[下载 0.3.1 预览版 macOS、Android、扩展和 CLI](https://github.com/leeguooooo/keytomo-server/releases/tag/v0.3.1-preview.1)。[KeyTomo 源码](https://github.com/leeguooooo/keytomo-server)公开可读。安装最新版命令行可用 `brew install leeguooooo/tap/keytomo` 即可安装，不用 Homebrew 的看[命令行安装和校验](docs/PACKAGING.md)。

## 开发分支的新功能

- 开发分支可逐项确认[地址和银行卡填充](EXTENSION.md)。空白单选下拉框支持城市、省州、国家和数字到期月、四位到期年。核对完整站点地址和用途后再确认。即使没有提交表单，网站也能读取选中的值。请仅用虚构数据测试。
- 浏览器扩展新建登录项时，可只保存当前 HTTPS 站点的来源。分步登录时可分别选择「仅填账号」「填入此账号」和「仅填验证码」。[匹配与填充限制](EXTENSION.md)
- **团队访问**。在「管理 → 团队访问」创建成员链接，再新建环境变量并勾选读者。项目和环境固定，默认仅所有者可读。访客需要担保人和有效期。成员不能打开个人库。链接持有者均能以该成员身份取值，请只用合成数据。详见[命令行说明](docs/team-cli.md)和[审核范围](docs/teams-api.md)。
- **一次性任务**。在「团队访问」允许成员申请指定操作，所有者在可信电脑上批准。申请人只能看到状态。程序通过标准输入接收所选变量的明文，必须单独审核。[查看操作流程和限制](docs/team-tasks.md)。
- **[定时任务](docs/team-machines.md#中文)**。所有者可在可信的 macOS 或 Linux 机器上为固定程序授权，限制变量、次数和有效期。调度器只传授权编号。持有机器凭据的人可以取得所选明文，仅用合成数据演练。
- **读者组**。在团队访问里选择「新建读者组」，一次勾选成员和变量。保存前核对每项变量最终的读者。移出组后，直接授权和其他组的授权仍会保留。要停止某个链接的全部访问，请撤销成员链接。
- 可选[指定邮箱领取](docs/shares.md)。配置发信服务后，收件人需要链接和邮箱验证码。免费套餐只能发给已验证的目的地址。
- [按字段分享](docs/shares.md)支持登录和安全笔记。普通链接可转发。选择「指定浏览器」时，让对方从同一站点的 `/share` 获取接收码，另行核对指纹后再创建。仅验证浏览器密钥。撤销无法收回已领取的内容。
- 开发分支可从「文件夹和附件」进入[条目版本](docs/versions.md)。默认关闭，启用后最多保留 50 个旧版本。还原时保留当前附件，默认保留当前文件夹。「恢复内容和原位置」可按 ID 放回仍存在的原文件夹，或恢复到未分类。终端用 `keytomo versions restore ITEM_ID VERSION_ID --with-folder`。
- 提醒还会标出同文件夹中内容一致且没有附件的条目，以及密码等于账号、只重复一个字符、由短片段重复组成或沿字母、数字和键盘行排列的登录。当前密码与已解锁个人条目中保存的旧密码完全相同时也会提醒。不会另外读取服务端版本或查询泄露数据库。不会自动合并或删除。
- 在详情页点垃圾桶可移到回收站，30 天内能从「管理」恢复。「文件夹和附件」中可归档。两者均不进入常规备份。旧版和 CLI 的 `remove` 仍永久删除。[部署与操作说明](docs/shelf.md)
- 找回未保存的密码需要在生成前勾选本机记录，每次打开编辑器默认关闭。在线解锁同一密码库后，在同一浏览器或应用里点「找回生成的密码」，按时间选择并填回。最多保留 10 条，24 小时后无法从界面恢复，过期密文在下次访问记录时清理。可随时清空。CLI 不留记录。
- 在登录条目里展开「密码、口令与 PIN 选项」，调整长度和字符。选择英文口令或运行 `keytomo generate --words`，默认生成 6 个以点分隔的随机词，可用 `--length` 指定 6–10 个词。离线词表来自 [EFF](https://www.eff.org/dice)（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，移除骰子编号）。终端用 `keytomo generate --help` 查看参数，生成结果会明文写到标准输出，请勿在录屏或日志中运行。
- 在「自定义字段」添加分区标题或关联条目。选择库内目标后保存，打开目标就能看到哪些条目关联了它。分区标题解锁后直接显示，请勿放密码。关联只用于在本库导航，不授予访问权限。
- 编辑条目时展开「自定义字段」，选择文本、隐藏文本、复选框或标签。标签以普通自定义字段保存，解锁后会显示，请勿用作秘密字段。支持从 1Password 导入的文本标签。
- 组合搜索 `tag:"工作/项目 A" type:login is:favorite`。父标签包含子标签。还支持 `title:`、`user:`、`has:file` 和 `type:note|card|identity|ssh`（类型任选其一）。
- 点击搜索框右侧的「筛选与排序」，按网站、条目类型、标签、账号、附件名、动态码或修改日期筛选，在应用前查看结果数。重置仅清空面板中的条件，当前文件夹和侧栏分类仍生效。锁定时清空搜索。
- 试试 `keytomo search 'site:example.org has:otp -tag:旧项目 sort:recent'`。网站域名精确匹配，不包含子域名。用 `file:"项目 A"` 查附件名，`is:untagged` 查无标签条目。修改时间按 UTC 计算，`after:2026-01-01 before:2026-02-01` 包含一月，不含二月一日。
- 普通关键词只查名称、登录账号、网站地址及应用包名。网址中的用户信息、查询参数和片段不参与匹配。搜索不读取附件正文、密码、动态码密钥或私密备注的内容。终端可能保留命令历史，勿在搜索词中输入秘密。
- 开发分支中，打开「管理 → 登录安全建议」或运行 `keytomo review --options`，查看与保存网址匹配的[通行密钥和两步验证指南](docs/sign-in-options.md)。本机无法得知其他设备已启用的方式。
- 「提醒」和 `keytomo review` 在本机检查 HTTP 登录地址、已过期和本月到期的银行卡，不会访问保存的网址。
- [功能覆盖与验收范围](docs/feature-coverage.md) · [仅使用虚构数据的团队演示](docs/team-audit.md)。这些变更尚未随旧版商店安装包交付。

## 在终端管理附件

使用 0.2.2 预览版 CLI 或本分支源码。官方 Bitwarden CLI 下载附件要求 Premium。先用 `keytomo list` 查看条目 ID，再用 `keytomo attachment list 条目ID` 查找附件 ID。下载的是明文，请指定新的私有文件路径。删除前需输入 `remove`，没有回收站。

开发分支的 macOS 和 Linux CLI 可用 `keytomo document add ./sample.bin` [单独保存文档](STORAGE.md)。输入标题并确认后，会读回核对内容，成功时只输出条目和附件的 ID。

```sh
keytomo attachment upload ITEM_ID ./sample.bin
keytomo attachment list ITEM_ID
keytomo attachment download ITEM_ID FILE_ID ./saved.bin
keytomo attachment remove ITEM_ID FILE_ID
```

**iPhone 内部测试**　收到邀请后，在 iPhone 上用受邀账号打开 TestFlight，接受 KeyTomo 邀请并安装最新测试版。首次使用请连接自己的 KeyTomo HTTPS 测试服务器，只用合成账号。GitHub 上的未签名 IPA 仅供开发者使用。

## 五分钟试用

需要 Node.js 24.2 或更高版本。基础功能不需要安装 npm 依赖，也不需要注册 Cloudflare 或 Bitwarden。

```sh
git clone --branch rewrite --single-branch https://github.com/leeguooooo/keytomo-server.git
cd keytomo-server
npm run dev
```

1. 打开终端显示的本机地址。新库会显示初始化表单。
2. 输入测试邮箱、至少 14 个字符的测试主密码和终端显示的一次性初始化码。请妥善保存主密码。
3. 新建两个同站账号，按 ⌘ K 或 Ctrl K，搜索用户名。用方向键切换，回车查看，Esc 锁定。

本机服务只监听 127.0.0.1，数据存在内存中。**结束进程就会清空测试库。** 需要保留条目时，请先在网页「管理」中创建加密备份。

## 选择连接方式

另开终端，在仓库根目录运行 `./bin/keytomo setup`。旧命令 `./bin/keytuft` 和 `./bin/bwu` 仍可用。

| 你的情况 | 选择 | 接下来发生什么 |
| --- | --- | --- |
| 已有 KeyTomo，或正在本机试用 | 1 | 填入服务根地址，登录或初始化 |
| 想在自己的 Cloudflare 上创建密码库 | 2 | 确认后授权 Wrangler，选账户，部署并初始化 |
| 已有 Bitwarden 美区、欧区或 Vaultwarden | 3 | 通过已安装的 [bitwarden-use](https://github.com/leeguooooo/bitwarden-use) 创建独立配置，原库保持不变 |

没有 Cloudflare 账号可先[免费注册](https://dash.cloudflare.com/sign-up)。部署使用 Workers、D1 和 SQLite Durable Objects，可以用 workers.dev 子域名，无需 R2、自有域名或个人 GitHub 仓库。账号共享免费额度，付费账户仍按原有套餐计费。先执行 `npm run deploy` 预览资源，准备好后再按照[部署指南](CLOUD.md)操作。请单独加密保管部署密钥。

**想继续用官方应用？** 先在 KeyTomo 建库，在[官方客户端的自托管设置](https://bitwarden.com/help/change-client-environment/)填入同一 HTTPS 根地址，不加 /api。官方云上的账号不会自动出现在你的自托管服务中。

## 账户保护

- 忘记真实库的主密码时，请使用事先保存的[加密备份](BACKUP.md)。[一次性恢复文件](docs/account-recovery-design.md)目前仅用于开发分支的本机合成演练，默认关闭，不能用于公网服务。不要把恢复文件提供给客服或 AI。
- 在「管理 → 账户安全」开启两步验证。把密钥添加到独立验证器，保存八个一次性恢复码。启用时使用的验证码不能重复使用，重新登录请等下一轮。
- 验证器丢失时，使用主密码和一个未用的恢复码登录，五分钟内可以用主密码关闭两步验证。恢复码不能代替主密码。
- 用 `keytomo activity --failures` 查看近 7 天账号或密码错误和第二步验证失败的次数。每 15 分钟分组，单类最多计到 64+。
- 打开「账户安全 → 登录与安全记录」或运行 `keytomo activity`，核对最近 500 条成功操作。用 `--after 120 --json` 增量读取，先检查记录是否有缺口。[范围和限制](docs/devices.md)
- 修改主密码或注销全部会话后，所有在线设备都要重新登录。其他设备的离线副本不会远程消失，请分别清除。

## 日常操作

- **切换语言**。登录页或管理页可切换简体中文、英语和日语。终端示例为 `./bin/keytomo --lang ja help`。
- **开发分支的附件恢复**。请先升级服务端与数据库。恢复或复制时，每条记录与其全部附件一起写入。中断后请同步并[重新预览](BACKUP.md)。
- **分类与附件**。支持创建和编辑登录、安全笔记、银行卡、身份、SSH 密钥。在详情页管理[文件夹和加密附件](STORAGE.md)，单个文件最多 1 MiB。
- **引用密码库字段**。用 [read 和 inject](docs/cli-references.md) 校验条目引用或本地模板。默认不输出明文。启用 `--reveal` 后仍需逐次确认，重定向前请自行核实接收方。
- **授权本机程序**。通过[单次授权](docs/AGENT.md)限定条目、程序摘要和参数，逐次同意后向受信程序的标准输入提供密码。

- **一个网站有多个账号**。打开[浏览器扩展](EXTENSION.md)，当前 HTTPS 来源匹配的账号排在前面。核对网址和用户名，点击填入。表单由你提交。
- **查找需要更换的密码**。切换「重复密码」或「少于 12 位」。检查在本机完成，不会把密码发给外部查询服务。长度筛选无法判断所有弱密码。
- **使用动态验证码**。登录项可保存 Base32 密钥或 otpauth TOTP 地址。选择查看或复制当前验证码。这是其他网站的登录验证码，不能为 KeyTomo 自身登录提供第二因素。
- **离线查看**。在可信设备的「管理」中主动开启[加密快照](OFFLINE.md)。断网时用主密码打开只读副本，核对快照时间。开发分支可离线新建和修改条目，草稿单独加密。新建需先同步新版快照。提交结果未知时使用原草稿重试，不要另建副本。联网后重新登录，在设置中逐项确认，冲突时选择保留的版本。
- **锁定**。两分钟无操作或页面转入后台会自动锁定。macOS 客户端可选择本次会话的 Touch ID 快速解锁，主动锁定会结束会话。指纹授权仍待签名真机验收。

### 设备通行密钥（实验）

[Android 14+](ANDROID.md) 和 [iOS 18+](IOS.md) 提供可选的本机通行密钥实现。仅用于新建的设备凭据，需要系统授权。Android 仅接受已核实应用签名和网站关联的原生调用。iOS 需要具备相应权限的签名真机，模拟器不具备 Secure Enclave。

**通行密钥不会跟随密码库同步，也不在条目备份里。** 重置设备或卸载前，请先在目标网站添加另一种登录方式。现有 Bitwarden 导出中的通行密钥仍会跳过。请勿用它作为唯一登录方式。

## 迁移与恢复

开发分支可把 1PUX 独立文档和有明确引用的条目附件一起迁入，每个文件最多 1 MiB。通行密钥和无法核验的附件会导致整条跳过。

网页和 CLI 可以识别 Apple 密码 CSV、1Password 1PUX v3 或 CSV、Chrome / Edge / Firefox CSV，以及 Bitwarden 个人库明文 JSON。打开「导入条目」后，先核对新增、重复和跳过原因。原文件留在本机，仅确认后才会写入加密条目。保留原库，核验后清理明文文件。详见[迁移中心](MIGRATION.md)。

```sh
./bin/keytomo import ./passwords.csv --preview
./bin/keytomo import ./vault.1pux --preview
./bin/keytomo import ./sample.json --map-folders
./bin/keytomo review
./bin/keytomo backup ./keytomo-backup.json
```

开发版可以在登录前点「检查备份」，或运行 `keytomo verify-backup ./keytomo-backup.json`。使用独立备份密码在本机核对时间、条目数和附件数量，不需要原服务器。

恢复时先在目标库完成初始化，再运行以下命令。输入独立备份密码，预览后确认。已存在的相同条目会跳过，写入完成后会读回核验。

```sh
./bin/keytomo restore ./keytomo-backup.json
```

[加密备份](BACKUP.md)保存条目，不包含主密码、设备会话或 Cloudflare 部署配置。请把备份密码和文件分开保存。遗失主密码时，只有可解密的独立备份才能帮助你在新库恢复条目。

## 终端

```sh
./bin/keytomo add
./bin/keytomo search example
./bin/keytomo get Example
./bin/keytomo code Example
./bin/keytomo sync
./bin/keytomo server status
./bin/keytomo server doctor
```

每条命令单独解锁。`get` 默认打码，只有显式指定 `--reveal` 才会输出密码。`code` 直接输出当前验证码，请避免在录屏或日志终端运行。配置文件 `~/.bwu-next/profile.json` 仅保存服务地址和邮箱，`logout` 删除此文件。

## 兼容范围

| 客户端 | 当前验证 |
| --- | --- |
| KeyTomo Web 和 CLI | 建库、登录项管理、迁移、加密备份、恢复。Web 还验证了断网重载和只读解锁 |
| [KeyTomo 浏览器扩展](EXTENSION.md) | Chrome for Testing、Edge、Brave 已验证登录、查看、锁定和合成表单。Firefox 验证临时安装和密码库操作。Safari 仍待实机验收 |
| 官方 Bitwarden CLI 2026.11.2、bitwarden-use 0.12.9 | 本机测试库三端编辑同一登录项。开发分支验证 1PUX 附件跨库恢复、旧版上传和下载、官方端保留文件名及隐藏字段 |
| 官方 Bitwarden Chrome 扩展 2026.11.3 | 登录、同步、解密、编辑，读回账号、密码和网址 |
| [macOS、iOS、Android](NATIVE.md) | macOS 已签名公证并启动，iOS 模拟器已安装启动，[iPhone 开发包](https://github.com/leeguooooo/keytomo-server/releases/tag/v0.2.0-ios.1)需先签名，Android 真机已验证公网登录、同步和密码填充 |

兼容范围以已测试的个人登录项为准。[Android 补丁](https://github.com/leeguooooo/keytomo-server/releases/tag/v0.2.1-android.1) 已在 Android 15 模拟器和 Android 16 小米真机上验证原生应用密码填充。首次唤起曾超时，重测通过。[iOS](IOS.md) 密码填充和两端通行密钥仍待真机验收。暂不支持组织共享或遗忘主密码后的原库找回。完整支持情况见[验证记录](docs/verification.md)。

## 开发

本分支独立实现服务端和客户端。网页、扩展、桌面与移动端共用 ui，CLI 复用相同的加密和读写模块。worker 提供 KeyTomo 接口与 Bitwarden 兼容接口。NodeWarden 基线保留在 main。

```sh
npm test
python3 test/terminal.py
npm run extension
```

KeyTomo 和 Bitwarden 没有隶属或背书关系。涉及安全问题请参阅 [SECURITY.md](SECURITY.md)，不要提交真实密码库。
