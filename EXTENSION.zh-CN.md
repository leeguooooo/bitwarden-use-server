# KeyTomo 浏览器扩展预览

[English](EXTENSION.md) · 简体中文

仅使用合成账号测试。运行 `npm run extension` 后，在 Chrome 的 `chrome://extensions`、Edge 的 `edge://extensions` 或 Brave 的 `brave://extensions` 开启开发者模式，选择「加载已解压的扩展程序」，打开 `dist/extension`。修改代码后请重新生成并刷新扩展。

1. 打开目标 HTTPS 登录页面，点击 KeyTomo 图标，或使用快捷键 Alt + Shift + U。快捷键冲突时可在浏览器扩展快捷键中调整。
2. 首次填写自己的 KeyTomo 服务地址并登录。默认仅记住地址和邮箱。开启离线查看后还会保存一份加密快照。跨域服务需要允许扩展发起的 CORS 请求。
3. 本站匹配项优先展示。可按账号搜索，在详情页核对完整来源与账号，再点击「填入此账号」。扩展不会自动提交表单。

## 地址和银行卡按字段填入（开发分支）

仅在隔离测试站点使用虚构资料。在线解锁后，在扩展里打开一张个人银行卡或一份身份资料，展开「选择要填入的字段」。选择一个字段，核对确认框里的 HTTPS 来源、端口和收货或账单用途，30 秒内确认。每次只填写一个空白输入框或单选下拉框，不提交表单。需要填下一项时重新选择。

地址和银行卡没有保存的登录网址限制。**当前网站能读取填入的内容**，即使你没有提交表单。先确认网站身份及用途。未选择的字段不会被发送。家庭共享、组织集合、需要再次验证的条目、证件号码、自定义字段和备注均不参与此操作。

- 支持姓名、公司、地址行、城市、省州、邮编、国家名称、电话和邮箱。银行卡可选持卡人、卡号、到期月、到期年和安全码。
- 要求顶层网页含明确标注 autocomplete 的可见控件，所属表单必须通过同源 HTTPS POST 提交。多个同用途控件、有遮挡、已有内容、跨域支付框及无法取得文档 ID 时无法填入。请手动核对，不要关闭浏览器安全设置。
- 单选下拉框最多支持 2,000 个选项。城市、省州和国家名称须与显示文字完全匹配。标记为 country 的国家代码按两个英文字母匹配，不区分大小写。到期月只接受 1 到 12 的数字，允许前导零。年份必须为四位数。月份和年份的显示数字须与选项值一致。不会猜测地区缩写、月份名称或两位年份。多个匹配项、重复选项值、隐藏或禁用的匹配项均会拒绝填写。
- 确认前扩展只探测控件类型和用途。切换标签、替换文档、修改网址或收货与账单用途后拒绝这次填入。页面脚本可能更改内容，失败时先核对当前网页，再决定是否重试。

## 为当前网站新建登录项

登录后点击新建。当前标签页为 HTTPS 网站时，可以点击「使用当前站点」把协议、主机名和端口填入空网址栏。页面路径、查询参数、片段和网页标题都不会被复制。账号和密码需要自己填写，保存前可以修改匹配规则。已保存的条目不会因打开另一个网站而自动增加地址。

## 匹配边界

- 即使保存时采用域名匹配，也要求 HTTPS 来源相同，包括主机和有效端口。路径前缀和完整网址规则额外生效。正则、禁止匹配、未知规则和需要重新验证的条目不能填充。
- 仅请求 activeTab 与 scripting。点击后检查当前标签、网址、顶层文档和账号是否仍相同。只向该文档的隔离环境传入所选账号。
- 仅处理可见且唯一的登录密码框。跳过 iframe、改密字段、跨来源提交、非 POST 表单及提交按钮覆写。允许没有 form 标签的单页登录组件。用户名输入触发页面变化时再次检查密码框。
- 填入后的内容可被目标网页脚本读取。请核对目标网站。不支持 Shadow DOM 或浏览器系统级凭据接口。

## 分步登录

开发分支支持手动分步填充。每次在新页面打开扩展并核对网址、条目和当前账号。点击只授权当前页面的单次操作。扩展不会替你点击下一步或提交表单，网站自己的脚本仍可能在输入后立即提交。

- 账号页点「仅填账号」，只接受唯一且显式标记为 `autocomplete="username"` 的可见账号框。普通邮件订阅框不会被当成登录入口。
- 密码页点「填入此账号」。如果页面只有登录密码框，不发送用户名。若同时有账号框，其中已有不同账号时停止。
- 验证码页点「仅填验证码」。只接受单个 `autocomplete="one-time-code"` 的可见输入框。扩展在本地生成动态码，剩余有效期不足一秒时提示稍后再试。不会传入验证码密钥。分成多格的输入框暂不支持。

每次填充前先检查字段和目标文档，不发送条目内容。确认后重新校验当前标签、网址、条目、锁定状态和字段，再向同一顶层文档填入。页面重新加载、焦点改变导致弹窗关闭或字段被遮挡时，请重新核对页面。

## 验证

```sh
npm run extension
node --test test/extension.test.mjs
node test/extension-browser.mjs
```

最后一项需本机已有 playwright-core 和 Chromium，可通过 PLAYWRIGHT_MODULE 和 CHROME_BIN 指定路径。它使用独立的临时浏览器上下文、合成登录页面和模拟的扩展 API。各浏览器实际加载扩展后的权限与弹窗行为见[验证记录](docs/verification.md)。

## Firefox 开发包

使用 Firefox 153 或更新版本，运行 `npm run firefox`，在独立测试配置的 `about:debugging` 中临时加载 `dist/firefox/manifest.json`。只用合成库。发布脚本会另打包 `keytomo-firefox-unsigned.zip`，供签名和审核。未签名文件不能当作商店版本分发。

[MDN 兼容数据](https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/scripting.json)列出了目标文档 ID 的最低版本。填入前会检查同一标签、顶层文档、网址和用户选择，取不到文档 ID 则取消操作。[数据权限声明](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/)涵盖发送给用户指定服务器的邮箱和身份验证信息。与 Chrome 版一样，未申请常驻网站权限。临时安装与正式签名分开验收。

## Safari 开发构建

在干净的 macOS 构建目录中运行以下命令之一，选定 Mac 或 iOS 模拟器。脚本通过 [Apple 的 Safari 打包工具](https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari)生成临时 Xcode 项目，编译未签名容器并核对内嵌扩展。每次使用独立工作目录。不会注册开发者标识、安装到用户设备或改变 Safari 设置。

```sh
python3 scripts/safari-preview.py macos
python3 scripts/safari-preview.py ios
```

单独运行 `node scripts/extension.mjs --safari` 会生成 `dist/safari`，供 Xcode 导入。Safari 清单不声明 Chrome 快捷键、常驻站点访问、后台脚本或原生消息权限。填充仍要求临时标签页授权和[目标文档 ID](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/InjectionTarget)。预检没有返回有效的文档 ID 时，不发送账号、密码或动态码。实际的站点授权、界面、填充和商店签名需要分别验证。当前预览包未包含 Safari 容器。

## 隔离验收

使用临时目录安装测试依赖，在仓库根目录运行。需要 Node 24 或以上，首次会下载 Chrome for Testing。应用只加载当前构建的扩展。测试使用全新浏览器配置、合成账号和拦截的测试网页。不要把测试启动参数加入日常浏览器或连接已有浏览器。

```sh
(
  set -eu
  tools=$(mktemp -d)
  trap 'rm -rf "$tools"' EXIT
  export PLAYWRIGHT_BROWSERS_PATH="$tools/browsers"
  npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund playwright-core@1.63.0
  export PLAYWRIGHT_MODULE="$tools/node_modules/playwright-core/index.mjs"
  node "$tools/node_modules/playwright-core/cli.js" install chromium --no-shell
  export CHROME_BIN=$(node --input-type=module -e 'console.log((await import(process.env.PLAYWRIGHT_MODULE)).chromium.executablePath())')
  node scripts/extension.mjs
  node test/extension-installed.mjs
  node test/extension-steps.mjs --headless-action
)
```

第一项用临时本机服务验证扩展登录、读回和锁定。第二项在无头浏览器里触发扩展操作，然后从扩展自己的页面调用已安装模块和真实脚本接口。检查临时授权前拒绝、三步输入、页面重载、单字段授权和跨站失效。仅此测试进程启用扩展调试，浏览器通过私有管道通信。交互弹窗的按钮测试另见 `test/extension-browser.mjs`。键盘快捷键路径限定在 GitHub 托管 Linux 虚拟机，不在日常桌面发送按键。
