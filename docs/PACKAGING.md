# KeyTomo 预览分发

预览包仅用于合成数据测试。发布到 GitHub Releases，不上传 npm。构建、校验与发布分开执行。

## 安装命令行

macOS 和 Linux 用 Homebrew：

```sh
brew install leeguooooo/tap/keytomo
keytomo --lang zh-CN setup
```

不用 Homebrew：

```sh
curl -fsSL https://github.com/leeguooooo/keytomo/releases/latest/download/install.sh | sh
"$HOME/.local/bin/keytomo" --lang zh-CN setup
```

安装包公开在 [leeguooooo/keytomo](https://github.com/leeguooooo/keytomo/releases)，源码在 [leeguooooo/keytomo-server](https://github.com/leeguooooo/keytomo-server)。要装指定版本，把标签传给脚本：`sh -s -- v0.6.0-preview.1`。

- 支持 macOS 和 Linux glibc 的 arm64、x64。包内含 Node 运行时，无需 npm。Cloudflare 部署另需 Wrangler 及其运行依赖。使用既有 Bitwarden 服务的配置入口另需安装 bitwarden-use。
- 仅安装 `~/.local/bin/keytomo`，保留其他工具的 bwu 命令。每次安装创建独立版本目录，切换 `~/.local/share/keytomo/current`，旧版本仍在 releases 目录。不要在部署过程中升级。
- 安装版的部署状态和密钥存放在 `~/.local/share/keytomo/.local/cloud`，Homebrew 和安装脚本共用，升级或卸载 Homebrew 包不会删除它。从源码切换到安装版前，应单独备份并恢复既有部署状态。不可删除该目录后再尝试更新服务。
- 仅当已验证本地安装包来源时，才可设置 `KEYTOMO_ASSET_DIR` 指定本地资产目录。安装器校验下载包对应的 .sha256，校验失败保留当前版本。同一发布账户下的校验文件不能代替独立签名。

## 生成发布候选

使用独立构建目录，准备 Python 3.10+、Node 24.2+、Git 和 curl。默认通过 git archive 读取当前提交，忽略本地修改。应在准备发布的确切提交上执行。

```sh
python3 test/packaging.py
version=v0.5.0-preview.1
revision=$(git rev-parse HEAD)
python3 scripts/package.py --version "$version" --revision "$revision"
python3 -B test/release-assets.py --version "$version" --revision "$revision"
(cd dist/release && shasum -a 256 -c SHA256SUMS)
```

- `test/release-assets.py` 针对完整的初始 21 个文件，检查文件清单、摘要、打包源码与当前检出的文件是否一致、RELEASE 标记、二进制架构、Windows CRLF 启动脚本及扩展权限。在追加桌面和移动端资产之前执行。运行时安装、真实浏览器操作和代码签名需要另外验收。
- 参数 `--target darwin-arm64` 可以重复传入，省略则生成 macOS、Linux 和 Windows 各自的 ARM64 与 x64 命令行包。指定 `--out` 可更换输出路径，已有目录不会覆盖。
- 在没有 Git 目录的构建机上，先从指定提交导出干净源码，再传入 `--source-dir . --revision <完整提交 SHA>`。此时提交号由调用者提供。不要对任意工作树使用这个模式。
- 官方 [Node.js v24.24.0](https://nodejs.org/dist/v24.24.0/) 的四份 tar.gz 和两份 ZIP 在脚本中固定了 [SHA-256](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt)。更新时核验官方发布签名与校验表后再更换。可提前将完整官方压缩包放在 `.local/node-cache`，命中缓存仍会验证。
- 输出目录包含平台命令行包、keytomo-server.tar.gz、keytomo-extension.zip、keytomo-firefox-unsigned.zip、install.sh、每份文件的 .sha256 和 SHA256SUMS。服务端源码包需要单独安装 Node，附有部署模板与静态页面，不包含账户状态。扩展压缩包根目录有 manifest.json。
- 归档只读取允许的源码路径，固定条目顺序、时间、权限和归属。比较可重复构建时请使用同一提交、标签、Node、Python 和压缩库版本。分发前解包确认无本地配置和凭据，检查 RELEASE 中的提交号，再用每个目标操作系统实测。
- GitHub Actions 从 Package KeyTomo 手动选择分支和标签字符串，使用 contents:write 将文件上传到该提交对应的既有私有草稿。若目标不是草稿或提交不匹配会停止。工作流不会创建标签、发布版本、部署或上传应用商店。

选择 verify_draft 时，工作流从当前提交对应的私有预发布草稿下载候选包，在四种系统和架构上检查安装、兼容命令和临时库读写。Linux x64 另测从 0.2.3 升级后是否保留原有命令、配置和部署目录。此模式不会上传或替换草稿资产。

## 重跑与中断处理

原生构建先在输出目录内暂存，核对字节数和 SHA-256，再依次写入提交标记、摘要与安装包。同名文件只有内容相同时才可复用；不同内容不会覆盖先前结果。中断后若只留下匹配的标记或摘要，可以使用同样的产物继续。不同构建应保存在独立目录，并明确核对来源。

草稿上传先验证本批文件及配对摘要，校验目标仓库、草稿状态、标签和完整提交号。任何同名文件的大小或摘要不匹配都会阻止该批上传。匹配的文件保留，只补缺少的文件。上传后重新读取草稿标识和 GitHub 提供的摘要。若命令中断或结果不明确，脚本不会自动再次上传，先检查草稿再恢复。该步骤不直接发布。

若本批包含 SHA256SUMS，它会在其余文件核对后才上传。分批追加原生附件不会自动替换早期的总清单。对外发布前仍须按完整附件集合核对最终清单。使用 `python3 -B test/stage-release.py` 可在无网络环境测试中断恢复和冲突拒绝。

## 公开发布

公开仓库 `leeguooooo/keytomo` 只放安装包、install.sh、LICENSE 和说明。安装包里的命令行、服务端和网页是可读的 JS，发布后收不回来，内部文档不进包。许可是 PolyForm Strict 1.0.0：个人和非商业用途免费，商用、改作和再分发需要另外授权。

1. 从 `rewrite` 上准备发布的提交构建四个目标：darwin-arm64、darwin-x64、linux-arm64、linux-x64。Windows 包尚未验收，不公开。
2. 解包检查，确认没有本机配置和凭据，再装一遍并跑 `keytomo help`。
3. 把四个包、install.sh、各自的 .sha256 和 SHA256SUMS 传到公开仓库的同名标签。要设为 Latest，安装脚本默认取它。
4. `leeguooooo/homebrew-tap` 定时核对校验值并更新配方。

## Windows CLI 候选包

解压与处理器对应的 `keytomo-win-x64.zip` 或 `keytomo-win-arm64.zip`，先用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 和发行版 SHA256SUMS 对照。进入解压后的 keytomo 目录，运行 `.\keytomo.cmd --lang zh-CN help`。同目录包含 bwu.cmd 和 keytuft.cmd，不会覆盖系统里已有的命令。不要将密码写入命令行参数。命令包自带校验过的 Node.js 运行时。

Windows 的登录、文件权限及一次性程序授权仍需单独验收。不要在 Windows 使用依赖 POSIX 文件权限的程序授权功能。Windows 客户端安装程序与此 CLI 包独立。

## 按候选版本验收

在 Installed KeyTomo preview checks 里指定版本和 edge、brave、firefox 或 mac-cli。Edge、Brave 和 Firefox 可以选择草稿或已有预览标签，mac-cli 只接受草稿。工作流先读取 GitHub 记录的 SHA256SUMS 文件摘要，再按草稿指定的完整提交号或已发布标签对应的提交检出代码。校验清单、安装文件和对应提交不一致时停止。浏览器先对比包内填充模块和检出文件，然后在临时配置中测试。Mac 安装后核对 RELEASE，再调用包内的 keytomo 和 bwu。

Firefox 使用工作流提交中的安装脚本，直接临时安装下载的 keytomo-firefox-unsigned.zip。安装前再次检查摘要、版本、扩展 ID、权限和候选提交的四个入口文件。测试用合成账户建库、添加条目、锁定、刷新、重新解锁和读取，结束后移除临时扩展。该检查不代表 Firefox 商店签名或正式发布。

Edge、Brave 和 Mac 的安装用例来自候选提交。这样旧版不必支持后续增加的命令，也不会被记作已通过那些新功能的验证。缺少对应测试脚本的早期版本不能通过该项验收。分支上的新功能需另跑 KeyTomo synthetic acceptance，并在新候选版本中重做安装测试。GitHub 上的摘要只能核对下载内容，不能代替独立签名。

## 检查客户端模块是否齐全

运行 `node --test --test-concurrency=1 test/firefox.test.mjs test/android-provider.test.mjs`，对临时生成的 Chromium、Firefox、Safari 目录和 Android 账号选择器解析入口模块，检查所有静态导入及指定的延迟加载入口。Android 还会核对 Kotlin 允许读取的资源列表。测试不启动浏览器或真实应用。

运行 `python3 -B test/packaging.py PackagingTests.test_staged_cli_and_offline_imports`，从独立暂存目录启动 CLI 帮助，并检查网页启动所需的模块是否被服务工作线程列入安装缓存。故意缺少文件、导出名错误或离线缓存不完整时应当失败。这些检查不替代安装包运行、断网重启和实际自动填充验收。
