# BWU Preview

一套独立开发的个人密码管理器。新客户端使用自己的服务接口，Bitwarden 兼容接口共用同一份加密条目。当前仅供合成数据测试，尚未经过独立安全审计。

本分支从空目录开始，未引入 NodeWarden 代码。旧实现保存在 main。新命令只在本仓库运行，不替换已有的 bitwarden-use。

## 本机体验

使用 Node.js 24.2+。本地测试服务只监听 127.0.0.1，使用内存数据库，退出后数据消失。

```sh
npm run dev
```

打开终端输出的地址，选择「创建新密码库」，输入测试邮箱、至少 14 位的测试主密码和本次初始化码。也可以另开终端运行以下命令并选 1。网页和 CLI 只需初始化一次。

```sh
./bin/bwu setup
./bin/bwu add
./bin/bwu search example
./bin/bwu get Example
```

CLI 每次操作单独解锁。get 默认打码，需要时显式传入 --reveal。配置保存在 ~/.bwu-next/profile.json，只含服务地址和邮箱。logout 删除此配置。

- **已有新服务**。选 1，输入 HTTPS 服务根地址。第一次注册需要初始化码。
- **需要 Cloudflare 服务**。选 2，确认后在用户自己的账户创建 Worker 和 D1。没有账户先[注册](https://dash.cloudflare.com/sign-up)，未登录时走浏览器授权，多账户需选择。无需个人 GitHub、R2 或独立域名。详见[部署、恢复和免费额度](CLOUD.md)。
- **已有 Bitwarden / Vaultwarden**。选 3，调用已安装的 bitwarden-use，新建独立 RBW_PROFILE。美区和欧区分别选 us、eu。需要官方托管账户时可从 [Bitwarden](https://bitwarden.com/) 注册。旧服务仍由旧客户端访问，不会自动迁移。
- **从 Bitwarden 迁移**。查看[字段支持范围](MIGRATION.md)，先用测试 JSON 预览。网页支持勾选保留文件夹路径，命令行运行 `./bin/bwu import ./sample.json --map-folders`。未加密导出文件包含敏感数据，请勿提交到 Git 或上传。

## 客户端

- Web 支持登录项增删改查、密码生成和多账号选择。⌘/Ctrl + K 搜索，方向键选择，回车打开，Esc 锁定。空闲两分钟或页面转入后台会锁定。剪贴板内容由系统保留。
- [Chrome / Edge 扩展](EXTENSION.md) 通过 `npm run extension` 生成，目录为 dist/extension。选择账号并点击填入，禁止自动提交。
- [macOS / iOS / Android](NATIVE.md) 共用 Tauri 2 工程和内置网页。尚未提供签名安装包。
- [官方客户端自托管设置](https://bitwarden.com/help/change-client-environment/) 使用服务根地址，无需附加 /api。请先在 BWU 创建测试账户。当前实测的是官方 CLI 的登录项互通，图形客户端兼容性待验。

## 架构和范围

一个实例只允许一个所有者。客户端本地派生密钥、加密条目，服务端保存密文、账户邮箱、带服务端密钥的登录验证值、会话摘要和必要元数据。接口与限制见 [SECURITY.md](SECURITY.md)。

独立接口包括 /v1/info、/v1/setup、/v1/items、/v1/logout。身份验证使用 /identity/connect/token。/api/sync 和 /api/ciphers 是兼容接口。暂未提供附件、组织、原生文件夹、二次验证、主密码更换、账户找回、离线同步、通行密钥填充和完整备份恢复。

## 验证

```sh
npm test
python3 test/terminal.py
BW_BIN=/path/to/bw node test/interop.mjs --bw --bwu
npm run extension
node test/browser.mjs
node test/extension-browser.mjs
node test/extension-installed.mjs
```

测试使用合成数据。终端测试需要 Unix PTY。互通测试需要 OpenSSL、官方 bw 和已有的 bwu，创建临时 HOME 和独立配置。浏览器测试需提供 playwright-core 和 Chrome for Testing，可设置 PLAYWRIGHT_MODULE 和 CHROME_BIN。最后一项使用全新浏览器配置加载实际扩展，填充动作另用模拟页面验证。
