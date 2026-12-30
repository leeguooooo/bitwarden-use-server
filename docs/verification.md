# KeyTomo 验证记录

2026-12-30 的预览验证使用一次性测试账户。除明确注明外，后端为本机 SQLite 适配器。所有客户端均针对同一个个人库接口测试。

| 验证对象 | 实测内容 | 仍未覆盖 |
| --- | --- | --- |
| 服务器 | 首位所有者、错误口令、令牌轮换和撤销、版本冲突、密文完整性 | 公网部署、配额耗尽、故障切换 |
| Web | 建库、生成、编辑、导入、移动宽度、锁定、重复密码筛选 | 大型密码库性能、无障碍完整性 |
| 断网 | 开启快照后断网重新加载、解锁、确认只读、清除 | 移动 WebView 的后台生命周期 |
| 恢复 | 网页备份、删除单项后补回，CLI 在新库恢复后读回原密码 | 完整服务灾备、并发恢复 |
| KeyTomo 扩展 | Chrome for Testing 160 使用新配置加载、解锁、读取和锁定。合成页面验证同源填充和拒绝条件 | Edge 安装、多步登录和真实站点填充 |
| Bitwarden Chrome 2026.11.3 | 独立桌面 Chrome 配置登录，读取密码、编辑用户名、读回网址和密码 | 真实设备后台推送和公网通知 |
| Bitwarden CLI 2026.11.2 / bitwarden-use 0.12.9 | 登录、同步、交替编辑同一登录项后解密，核对版本冲突处理 | 所有高级命令 |
| macOS | ARM64 Rust 编译、导航限制和模拟钥匙串交互 | 正式签名、真实指纹、系统自动填充 |
| iOS | ARM64 模拟器应用构建 | 真机授权、签名、启动和同步 |
| Android | 共用源码和构建配置 | APK 构建与实机验收 |

## 复现

在有余量的开发环境中串行运行。终端测试需要 Unix PTY，官方 CLI 互通测试需要 OpenSSL、bw 和 bwu。所有测试均应使用合成数据。

```sh
npm test
python3 test/terminal.py
BW_BIN=/path/to/bw node test/interop.mjs --bw --bwu
npm run extension
node test/browser.mjs
node test/recovery-browser.mjs
node test/extension-browser.mjs
node test/extension-installed.mjs
BW_EXTENSION=/path/to/unpacked-bitwarden node test/official-browser.mjs
```

网页测试需要 playwright-core 和 Chromium，可通过 PLAYWRIGHT_MODULE 和 CHROME_BIN 指定路径。实际扩展加载使用 Chrome for Testing。官方扩展用已解压的发行包和有界面浏览器。无界面模式曾停在加载页。普通测试没有使用个人浏览器配置，未访问真实密码库。

运行 `node test/workerd.mjs` 需要 Wrangler 4.151.3 和 Node.js 24.2+，仅创建临时本地数据。可以用 WRANGLER_BIN 指定命令绝对路径。公网验证前请阅读[部署指南](../CLOUD.md)。

动态验证码遵循 [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238)，测试覆盖标准时间向量和参数拒绝。站点验证码不为密码库本身提供第二因素。
