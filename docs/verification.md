# KeyTomo 验证记录

## Android 自动填充修复 · 2026-12-31

- [离线复现](https://github.com/leeguooooo/keytomo-server/actions/runs/52912267735)中，用户在选择器输入服务器、邮箱和密码时，系统又发出填充请求，导致原应用的一次性授权失效。修改只拒绝选择器自身发来的请求。对其他应用继续执行旧授权撤销、精确签名绑定、用户确认、时限和单次交付检查。
- [修复后复测](https://github.com/leeguooooo/keytomo-server/actions/runs/52913971299)使用 API 35 临时模拟器，调试包用虚构记录替代服务器。取消后两个输入框仍为空。证书不符的记录未出现，原生确认框中的包名和账号完全匹配。测试应用分别核验密码和单独填入的动态验证码。两次各有三次选择器自身的请求被拒绝。
- [1.0.2 ARM64 构建](https://github.com/leeguooooo/keytomo-server/actions/runs/52913447362)来自 4550b33，版本码 1000002。核对 CI 归档、源码版本、权限、资源和库后在本机签名。独立测试草稿 `v0.6.1-android.2` 下载件与本地一致，APK SHA-256 为 `2e99badf89398854b2cbcb30681c67bdbe4e308cf58215b5adc46834da66b392`。未替换官网包。
- [签名包覆盖升级](https://github.com/leeguooooo/keytomo-server/actions/runs/52914903925)从 1000000 升级至 1000002，确认 UID、首次安装时间和日语偏好保持不变。没有用真实密码库。
- [659cbf9 综合验收](https://github.com/leeguooooo/keytomo-server/actions/runs/52914086838)通过 434 项 Node 测试，零跳过。旧数据升级、终端、D1、界面与本地化、Bitwarden CLI 及官方扩展互通、Firefox 和 RustSec 检查通过。与 4550b33 的差异仅涉及模拟器测试脚本。
- [加入下载检查后重跑升级](https://github.com/leeguooooo/keytomo-server/actions/runs/52916589157)通过。下载件必须与发行元数据中唯一 APK、SHA256SUMS 及预览证书一致。另有 6 项用例覆盖正常下载、错误版本、重复条目、多余 APK 和文件变化。
- [签名包首轮填充](https://github.com/leeguooooo/keytomo-server/actions/runs/52915133734)通过了密码填充。验证码表单启动后未看到自动建议。[第二轮](https://github.com/leeguooooo/keytomo-server/actions/runs/52916194476)未找到服务器输入框。后续测试由模拟器点选独立验证码输入框，等页面稳定后再定位服务器字段。
- [第三轮签名包复测](https://github.com/leeguooooo/keytomo-server/actions/runs/52916971092)显示原生确认框，确认后目标应用仍显示两个输入框未收到值。未进入验证码阶段。此后分开启动两个表单，任一未通过都判整轮失败。
- [验证码未回填的诊断](https://github.com/leeguooooo/keytomo-server/actions/runs/52931508399)显示，点确认后不到 1 秒选择器就交回了结果，但 Android 报 `session not active` 并丢弃。交付前 0.8 秒内，新模拟器两次收到 Google 下发的自动填充配置。同一轮稍后用同一个签名包再填，验证码通过。[不联网的发行构建](https://github.com/leeguooooo/keytomo-server/actions/runs/52928477633)也通过。判断是测试环境中断了系统会话，应用代码未改。
- [关闭配置同步后的签名包复测](https://github.com/leeguooooo/keytomo-server/actions/runs/52932549260)通过。1.0.2 签名包连接临时合成库，目标应用分别核对密码和验证码，取消时没有填入内容。范围是 API 35 模拟器，尚未在真机上验证。真机如在填充途中遇到同类系统配置更新，会重新显示建议，需要再点一次。
- 关闭配置同步后，同一签名包共跑 6 轮，4 轮通过（52932549260、[52934413687](https://github.com/leeguooooo/keytomo-server/actions/runs/52934413687)、[52936346665](https://github.com/leeguooooo/keytomo-server/actions/runs/52936346665)、[52937269440](https://github.com/leeguooooo/keytomo-server/actions/runs/52937269440)）。另外 2 轮（[52933510990](https://github.com/leeguooooo/keytomo-server/actions/runs/52933510990)、[52935274463](https://github.com/leeguooooo/keytomo-server/actions/runs/52935274463)）的验证码表单停在登录前：测试脚本读到的界面缺一个输入框，没有进入填充。脚本随后改为直接查询当前焦点，改后连续 2 轮通过，但这 2 轮没有遇到缺框，补读逻辑尚未在实际缺框时验证。

## 0.6.1-preview.1 候选包 · 2026-12-31

[候选提交 95f2d8c](https://github.com/leeguooooo/keytomo-server/tree/95f2d8c9f205c138bfe7673d6af3b8a02f513ca8) 对应 GitHub 发布草稿，尚未公开发布。以下结果使用合成数据，不能代替独立安全审计。

- [综合验收](https://github.com/leeguooooo/keytomo-server/actions/runs/52903476139)通过 433 项 Node 测试，零跳过。单独通过 0.6.0 数据升级、终端交互、Wrangler 本地 D1、离线新建、回执复查、登录前备份检查、恢复演练、三语界面、官方 Bitwarden CLI 2026.11.2 和官方浏览器扩展 2026.11.3。RustSec 检查通过，覆盖 Cargo.lock。
- [Chromium、Firefox、WebKit](https://github.com/leeguooooo/keytomo-server/actions/runs/52903550666) 均通过回环服务停止后新页面离线解锁和草稿测试。此结果不包含独立 Safari 应用安装。
- [打包任务](https://github.com/leeguooooo/keytomo-server/actions/runs/52904975654)生成六份 CLI、服务器、两个扩展、安装脚本及校验文件。逐项核对 GitHub 的资产摘要、配套摘要和 SHA256SUMS。[安装验收](https://github.com/leeguooooo/keytomo-server/actions/runs/52905330344)通过 macOS 和 Linux 的 ARM64、x64 安装与交互命令测试。Windows ARM64 和 x64 通过 ZIP、架构、三个入口、口令与 PIN 检查，没有验证 Windows 上的登录流程。
- [Firefox](https://github.com/leeguooooo/keytomo-server/actions/runs/52905347108)、[Edge](https://github.com/leeguooooo/keytomo-server/actions/runs/52905363936) 和 [Brave](https://github.com/leeguooooo/keytomo-server/actions/runs/52905379266) 从草稿下载并临时安装对应扩展。Firefox 完成建库、写入、锁定和重开。Brave 另测快捷键与分步填入。未从商店安装。
- [桌面安装器](https://github.com/leeguooooo/keytomo-server/actions/runs/52903884074)验证 Linux Debian 与 Windows NSIS 的构建、安装和启动。该任务使用 check-only，未上传安装器。
- [Android ARM64](https://github.com/leeguooooo/keytomo-server/actions/runs/52905604889) 的未签名产物从 CI 下载后核对工作流、提交、外层摘要和 APK 摘要。使用本机预览证书签名。包名、版本 1.0.1、版本码 1000001、合并清单、ARM64 库、11 个自动填充资源文件和证书指纹已核验。上传草稿后重新下载，签名 APK 和独立摘要文件逐字节一致。另一次远端本机构建不用于草稿。
- [iOS 首轮产物](https://github.com/leeguooooo/keytomo-server/actions/runs/52903681278)的主程序和扩展均使用 iOS 18.5 SDK，未送签或上传。后续构建改用 macOS 26，并检查 Xcode、Info.plist 和 Mach-O 中的 SDK 版本。
- [iOS 1.0（6）](https://github.com/leeguooooo/keytomo-server/actions/runs/52906442546) 从 bf8ef82 单独构建，使用 iOS 26.5 SDK。主程序和自动填充扩展通过分发签名与权限校验，App Store Connect 已处理为 VALID。构建检查与 TestFlight 分发、真机验收分别记录。
- [Safari](https://github.com/leeguooooo/keytomo-server/actions/runs/52906884130) 的 macOS 和 iOS 容器均通过未签名构建及嵌入扩展检查，尚未验证从商店安装。
- [旧版 bwu 互通](https://github.com/leeguooooo/keytomo-server/actions/runs/52906655313) 用隔离的合成账号验证 bwu 0.12.9、官方 Bitwarden CLI 和候选服务端的交替编辑、附件下载与过期写入拒绝。
- [Android 全新安装](https://github.com/leeguooooo/keytomo-server/actions/runs/52908131382) 在 API 35 模拟器上验证已签名 APK 的登录页和系统自动填充入口。
- [Android 覆盖升级](https://github.com/leeguooooo/keytomo-server/actions/runs/52911210508) 在隔离模拟器上安装 1000000 版，切换日语并强制停止，重开确认后使用 `adb install -r` 升至 1000001 版。应用 UID、首次安装时间和日文登录页均保留。本项未写入密码库。
- [Android 系统填充](https://github.com/leeguooooo/keytomo-server/actions/runs/52911432405) 未通过。临时合成库中，选择器显示了预期的应用签名和匹配账号，未显示证书不符的测试条目。点选后测试应用回到前台，未观察到原生确认框，未验证密码填入，动态验证码阶段未执行。已清理测试凭据和临时云资源。


## 公开命令行与离线条目兼容性 · 2026-12-31

[公开 CLI 0.6.0-preview.1](https://github.com/leeguooooo/keytomo/releases/tag/v0.6.0-preview.1) 的四份 macOS 和 Linux 归档头部 RELEASE 标记均为 41cb8fe。总清单列出的五个摘要与 GitHub 元数据相符，安装脚本与本地一致。仅回查了归档头部、清单及安装脚本，未声称重新下载核验全部归档。该提交有 `verify-backup`，不包含 `document add` 或下述修复。

[首次互通测试 e46cce8](https://github.com/leeguooooo/keytomo-server/tree/e46cce8258f9e922ffbee9fad12b1cfc8e852608) 使用官方 bw 2026.11.2 读取离线新建条目成功，编辑返回 409。用固定时钟重现毫秒被省略的问题。[5fbae6a](https://github.com/leeguooooo/keytomo-server/tree/5fbae6a7750ee5062dfd1a106c92efd884dcb270) 统一创建时间精度，旧版迁移按原始回执和时间戳限定范围。9 项本机版本测试通过，覆盖跨年、重复迁移、普通条目、已编辑记录、陈旧版本拒绝和加密正文保留。

### 0.6.0 原库就地升级

`node --test test/upgrade-060.mjs` 从公开包标记的源提交读取旧版 Worker、数据库结构和客户端。在临时回环服务里创建账户、文件夹、含二进制附件的文档和两份离线草稿。旧版提交其中一份并在同一秒编辑，重现省略毫秒时返回 409。在同一数据库中执行 [新版迁移](https://github.com/leeguooooo/keytomo-server/tree/1b5f5d10cfcdcf639acb3fd075d0530f5c73e85f) 两次后，核对账户标识与密钥封装、条目密文、创建时间、文件夹、附件、会话和新建回执均未改变。两个旧会话继续可用，整秒格式编辑成功，旧修订号被拒绝。新客户端读回密码与备注，核对附件字节，确认剩余草稿后旧客户端读到唯一新增条目。

这次演练使用内存 SQLite 和匹配历史提交的客户端模块。它没有更新公网服务，也不能替代实际官方 CLI 和 Wrangler D1 复测。

### 临时公网 Worker 与 D1

在个人账户使用新建的隔离 Worker、D1 和通知命名空间，从 41cb8fe 升级到 b2bdff8。第一次运行时，公开标识已匹配，初始化阶段收到 404。清理后新建环境，等待路由稳定再检查两次标识，成功创建合成库，复现旧版 409。未确定首次 404 的具体原因。

升级后的公网服务保留两个旧会话。旧客户端读取原创建时间、封装密钥、密码密文与新修订时间。省略毫秒的编辑成功，重复旧版本的写入被拒绝。新客户端逐字节核对原文档附件，测试另一份草稿在服务端写入成功后丢失回包的情形。只读核对返回内容一致，确认后两个旧客户端均读到预期条目，未重复创建。删除测试账户后验证服务重新允许初始化。两次试验的全部临时 Worker、D1 与通知命名空间均已复查不存在，常驻部署没有变更。

在另一个隔离的本地服务上，官方 bw 2026.11.2 实际编辑了 b2bdff8 的离线新建条目，保留精确网址规则。旧版 bwu 0.12.9 读回密码成功，但同轮 1PUX 附件下载报错。

使用同一提交和相同发行二进制，在全新临时配置和合成库上复测通过。官方 bw 编辑离线新建的登录项后保留精确网址规则，旧版 bwu 读回密码。旧版还验证了两份恢复自 1PUX 的附件、文件名默认隐藏、下载字节和文件权限、过期写入拒绝及只删除新上传的文件。第一次出现的旧版代理附件错误原因未确认，仍需跟踪。

[d69e1ec](https://github.com/leeguooooo/keytomo-server/tree/d69e1ec) 在建库前增加匿名路由检查。15 项部署测试通过。随后用 1ce596f 新建临时服务，匿名检查通过，立刻建库和第一次登录成功，第二次登录返回 404。该环境已经清理。

[e9daefd](https://github.com/leeguooooo/keytomo-server/tree/e9daefd) 对未初始化的 workers.dev 服务增加跨一分钟的路由复查。16 项本机部署测试通过。另建全新临时环境，脚本返回后未额外等待即建库，两个客户端登录、保存文档、确认离线新建、兼容格式编辑和拒绝过期写入均成功。测试删除账号后重新核对空库状态，并通过资源清单确认临时 Worker、D1 和通知命名空间均已移除。此次测试没有改动常驻服务。一次成功不能证明所有边缘节点都同时就绪，也未确定原先 404 的具体原因。

## iOS 密码、验证码与通行密钥 · 2026-12-31

[提交 e46cce8](https://github.com/leeguooooo/keytomo-server/tree/e46cce8258f9e922ffbee9fad12b1cfc8e852608) 在隔离的 macOS ARM64 目录用 Xcode 27.2、iOS Simulator SDK 27.2 执行 `node test/ios-native.mjs`。首先用 clang 对 iOS 扩展源码做语法检查，再用 macOS SDK 编译和运行合成数据测试。通过的范围包括原库解密、网址与权限筛选、取消后不再返回凭据、密码与验证码请求隔离、SHA-1/256/512 三组公开验证码样例、过期时间及七个时间边界条件。另有 5 项配置和源码检查通过。

本机 5 项分发检查测试通过。用 1.0（5）归档中的扩展配置复核，新版校验能识别缺失的验证码能力。此轮没有编译或安装完整 iOS 应用，没有签名、上传 TestFlight 或在 iPhone、iPad 系统选择器中验证。

## 离线新建与原库校验 · 2026-12-31

[开发分支 996cc91](https://github.com/leeguooooo/keytomo-server/tree/996cc91c34904647370a1df8859ab5ba7475f946) 使用本机内存 SQLite 和合成账号分批验证了新建、断网时继续编辑、空库、禁止自动提交、回包丢失和四次并发请求复用同一回执。强制插入失败不会留下回执；永久删除后重试不会重建，注销清理回执。相同邮箱和主密码重建的库不能接收旧草稿。缺少回执表时保留草稿，不改用普通创建接口。该功能尚未部署到官网服务或纳入 0.5.0 草稿。

## 跨版本离线数据兼容 · 2026-12-31

`node --test --test-concurrency=1 test/android/offline-upgrade.mjs` 的两条本机用例通过。从 [0.4.1](https://github.com/leeguooooo/keytomo-server/tree/4d2602d587123b55916f2050e641bf14021ab500) 和 [0.5.0](https://github.com/leeguooooo/keytomo-server/tree/5aa5035bbaf193ac2f7836e329042acfd6433837) 的 Git 对象加载原版客户端及存储模块，连接临时回环服务。当前客户端断网解锁两份旧快照，原条目 ID、密钥和密码保持一致。错误主密码被拒绝，检查期间没有发出网络请求，也没有修改旧快照。0.5.0 的未提交草稿在另一端修改备注后提示冲突，明确选择后才覆盖。在线同步后，两种来源均能离线新建并经手动确认提交。

实际 0.5.0 APK 的签名与包名核对通过，版本码仍与官网 0.4.1 相同。升级脚本的两项元数据测试通过。以上使用内存存储或只读安装包检查，没有安装 1.0.1，没有验证 Android 设备上的原地升级或 WebView 数据持久性。

## Android 下载件核对 · 2026-12-31

从[官网下载页](https://keytomo.leeguoo.com/en/android/)取得的 ARM64 APK 长 12,664,302 字节。SHA-256 与 0.4.1 预览包及网站配置一致，Android Build Tools 36.0.0 的 apksigner 验证通过，证书 SHA-256 与页面公示一致。0.5.0 草稿同名 APK 为 12,709,435 字节，两者的 versionName 均为 1.0.0，versionCode 均为 1000000。不能根据应用显示版本推断下载内容。下次 Android 发布前须使用更高版本码并验证原地升级，避免卸载丢失本机草稿。

## Chrome 商店与开发版的区别 · 2026-12-31

2026-12-31 再次只读查询，Chrome Web Store 的 0.3.2 状态为 `PUBLISHED`。App Store Connect 中 Mac 1.0（4）为 WAITING_FOR_REVIEW，iOS 1.0（3）为 REJECTED。以下是上架前的记录。

Chrome Web Store 的 `fetchStatus` 在本次只读查询中返回已提交版本 0.3.2，状态 `PENDING_REVIEW`。尚无发布成功的确认。此次没有重新提交。与该版本对应的本地 ZIP 有 31 个文件，清单声明 `activeTab` 和 `scripting`，SHA-256 为 `86d93390c205041e23ee4f0a0585f84c4f3d51ee07e2cc704b4e0b0c074a13e6`。该摘要仅指本地文件，未从商店下载比对。0.5.0 草稿和其后开发分支的测试均不能作为 0.3.2 商店安装的证据。

## 离线新建回执复查 · 2026-12-31

[21bd793](https://github.com/leeguooooo/keytomo-server/tree/21bd793f42488013065514a9c9f00528b07f1b28) 在合成账户和内存 SQLite 上通过四项定向测试。提交后丢失响应，使用只读核对及再次确认时仅请求回执和对应条目，没有重复写入。单条核对不替换完整快照。线上内容变更和删除均停止重新创建。核对时锁库并重新登录，旧任务停止；接口返回 404 时保留草稿。独立浏览器和 Wrangler D1 仍需验证此提交。

## 0.5.0 草稿回查 · 2026-12-31

从 GitHub 重新下载 v0.5.0-preview.1 的 SHA256SUMS 和两份浏览器 ZIP。清单摘要与 GitHub 资产记录一致，清单包含 13 项，早期清单的 10 项全部保留。两份 ZIP 的哈希和[原始提交 5aa5035](https://github.com/leeguooooo/keytomo-server/tree/5aa5035bbaf193ac2f7836e329042acfd6433837)的逐文件清单均匹配。未替换草稿资产。此结果不包含后续新增的密码提醒和下拉框功能。

安装工作流通过 actionlint。使用只读 GitHub 查询验证了草稿提交、已发布预览标签解析和 Mac 草稿限定。[Edge 验收任务](https://github.com/leeguooooo/keytomo-server/actions/runs/52885988654)因 Actions 预算限制未启动，安装步骤未执行。Firefox 的下载件通过本地版本、摘要、权限和入口文件检查。错误版本与错误摘要均被拒绝。Firefox 实际安装仍待验收。

## 扩展下拉框、密码提醒和发布包检查 · 2026-12-31

[客户端 c20ae2a](https://github.com/leeguooooo/keytomo-server/tree/c20ae2a7ffbe7170d50c90da542141b8fc07e109) 在远端 macOS 临时目录通过 397 项 Node 测试，零跳过。仅使用合成数据。中英日三种界面的密码提醒及安全指南测试通过，测试未观察到浏览器向外部站点发 HTTP 请求。测试目录已清理。

- [浏览器验收脚本 08fd8a1](https://github.com/leeguooooo/keytomo-server/tree/08fd8a17332391db840b8a9fe9f5d932cdb5a7d8) 在隔离网页中从构建出的扩展加载填充函数。数字月、四位年、国名、两字母国家代码、省州和城市通过。重复选项、禁用项、隐藏项、跨站提交、控件类型或用途变化均被拒绝。弹窗另外使用模拟浏览器接口测试。
- Chrome for Testing 153.0.8010.12 使用空配置临时安装未打包的扩展，验证登录、读取和锁定。实际脚本接口填入获准的到期月，拒绝重复确认、账单改收货和同网址替换文档，跨站后原授权失效。此轮未在 Chrome 商店安装。Firefox、Safari 只验证构建。
- [发布校验 d161087](https://github.com/leeguooooo/keytomo-server/tree/d161087d4f4fa8acff176324ece300a5446a7386) 在隔离目录生成 Chromium 和 Firefox 测试 ZIP。每包 46 个文件，逐项核对路径、文件类型、正文、四份本地化元数据和版本化清单。两个正常包通过，共 18 个异常样本均被拒绝。未更改现有发布草稿。

## 历史版本恢复原位置 · 2026-12-31

[提交 5e0c4a2](https://github.com/leeguooooo/keytomo-server/tree/5e0c4a2cbf49ca44ef909468af7b5f5570cb66e3) 在隔离的远端 macOS 目录通过 394 项 Node 测试，零跳过。合成库覆盖同名文件夹、原文件夹改名、移回未分类、取消、确认时删除、指定错误 ID 和仅还原内容。测试保留当前附件并核对解密结果。

Chrome 通过 `node test/version-browser.mjs` 核对原文件夹名称按文本展示、确认界面包含 ID、保存后重新读取名称和位置。原有终端、扩展构建与弹窗、浏览器安全设置、多语言和恢复提醒回归通过。初次运行 D1 脚本时临时目录未安装 Wrangler，未进入 D1 断言。

补装 Wrangler 4.151.3 后，[D1 联调](https://github.com/leeguooooo/keytomo-server/tree/9df9236a2c26817e27e768081623a316839e8519)通过。测试条目移到未分类，再恢复到原文件夹，重新下载当前附件并解密核对内容。[终端用例](https://github.com/leeguooooo/keytomo-server/tree/2307cbf71afea715daadc047d7359c5896f32acf)通过，隔离伪终端完成版本选择、原位置确认、恢复及再次添加关联。尚未在原生安装包、常驻服务或商店版本上验收此功能。

## 邮箱验证分享 · 2026-12-31

[提交 2a02989](https://github.com/leeguooooo/keytomo-server/tree/2a02989a28d40245a92f4384902bf058d674ab2a) 在远端 macOS 隔离目录通过 393 项 Node 测试，零跳过。覆盖过期、撤销、发码上限、尝试次数、重放、投递失败、迟到的失败回执及数据库迁移不完整。Chromium 用合成邮件验证了输错后重试和正确领取，扩展构建、弹窗、浏览器和多语言回归通过。

Wrangler 首轮没有收到回环 HTTP 请求，随后一次诊断脚本编译失败。修正测试入口后确认模拟发信接口已被调用，但回环投递仍未成功。最终改用一次性本地 D1 收件箱模拟邮件服务，运行 `node test/workerd.mjs`。两个请求同时用同一验证码领取限看一次的分享，一次返回 200 且解密内容一致，另一次返回 404。收件箱仅存在于测试入口，测试结束删除。

未向外部地址发送邮件，未验证真实邮件供应商、域名配置或送达率。未更新常驻服务或商店版本。

## 指定浏览器分享 · 2026-12-31

[提交 3070414](https://github.com/leeguooooo/keytomo-server/tree/30704146a59398f2561b42ee5fcadd954c1a9c0a) 在远端 macOS 临时目录通过 384 项 Node 测试，无跳过。仅使用合成账号和临时浏览器配置。首轮浏览器脚本创建了只允许单页的浏览器上下文，改用多页上下文后重新验收。

- Chromium 生成接收码、刷新后复用本地密钥。发送人更改接收码会重置指纹确认。模拟旧服务端拒绝时没有改发普通链接。转发给另一浏览器配置时没有发出领取请求，正确浏览器可正常领取。删除并重建接收密钥后另一标签页清除了旧码。
- Wrangler 本地 D1 验证绑定模式拒绝普通领取、错误证明不扣次、一次性链接并发领取只有一个成功，以及撤销拒绝。原有普通分享、浏览器安全设置、扩展模拟弹窗、三语界面和恢复提醒回归通过。
- 本轮没有部署公网或更新商店包。只验证指定浏览器持有密钥，不核验用户邮箱或身份。未做独立安全审计。详见[分享说明](shares.md)。

## iPhone 和 iPad 真机包 · TestFlight 1.0（5）· 2026-12-31

[构建输入 9cdec40](https://github.com/leeguooooo/keytomo-server/tree/9cdec40cd32128438afae265a4c23b985a4c31ba) 包含开发分支的筛选、账户活动和自动填充取消处理。与 GitHub 0.5.0-preview.1 中的 iOS 模拟器包分开验证。账户活动和失败统计需要配套服务端与数据库升级。

- 在隔离的 macOS 构建目录比对原生输入与提交的 Git 对象，使用 Xcode 27.2、Rust 1.101.0 和 Tauri CLI 2.13.1 构建。宿主与凭据扩展均为 iphoneos ARM64，检查了 App Store 图标。原生合成测试验证取消后不交付候选，已返回的候选无法继续取得密码，正常完成路径可交付。
- 在签名机导出分发包，两个目标都核对版本 1.0（5）、分发证书与描述文件、AutoFill、通行密钥声明和调试权限。签名检查见 [iOS 分发说明](../IOS.md)。Apple 校验成功。上传工具曾打印本地路径错误，App Store Connect 最终回读上传状态 COMPLETE，处理结果无错误、无警告，构建为 VALID。
- 完成出口合规答复并分配给既有内部测试组。核对 TestFlight 内部状态 IN_BETA_TESTING，未提交外部测试或更改商店审核构建。内部组可用不代表已在设备上安装。真机自动填充、系统生物识别、通行密钥注册和 App Store 审核仍需单独验收。

## 失败登录统计 · 2026-12-31

- [13d297c](https://github.com/leeguooooo/keytomo-server/tree/13d297c09f99eacf80869a4a5dea391ffdb4f498) 通过伪终端、隔离浏览器和 383 项 Node 测试。首次 D1 联调的新增请求触发 15 次认证操作的限流。没有调整服务端额度。
- [1074a64](https://github.com/leeguooooo/keytomo-server/tree/1074a64a6f89092aa50737d06639687b44253581) 在 Wrangler 本地 D1 复用已有的旧密码和重复使用恢复码两个场景，分别计数一次。常规两步验证提示没有增加计数。完整恢复演练通过，覆盖失败回滚、并发恢复只完成一次、旧会话失效和原条目密钥不变。
- [93545ff](https://github.com/leeguooooo/keytomo-server/tree/93545ff5a0ad79e9e551e3346c1d52f3f0c257ea) 在隔离的远端 macOS 目录重新通过 383 项 Node 测试，无跳过。网页使用合成第二步失败计数验证账户安全提示和查看明细。扩展构建、模拟弹窗、语言切换与恢复提醒回归通过。本轮未接入生产库或商店安装版，未纳入 0.5.0-preview.1 草稿。

## 账户活动与登录会话 · 2026-12-31

- [2d8b19c](https://github.com/leeguooooo/keytomo-server/tree/2d8b19cf5d2967a3f2f1d3e62fcbfdebd2b428e0) 在隔离的 Wrangler 本地 D1 上验证当前会话和首次登录记录，另通过账户删除、会话失效和多附件恢复。真实终端初测发现登录提示仍带邮箱。
- [6397b2d](https://github.com/leeguooooo/keytomo-server/tree/6397b2de022269dd1fdac58bdd103015056aae67) 的活动命令只提示服务根地址。远端 macOS 通过 380 项 Node 测试，无跳过。伪终端分别核对提示和可解析 JSON，检查邮箱、主密码及合成条目秘密未进入输出。Chromium 验证撤销其他会话后查看移除记录、切换时间范围，另通过恢复提醒、扩展模拟弹窗和语言回归。
- [5141cb8](https://github.com/leeguooooo/keytomo-server/tree/5141cb8f63d3011dbbb79b2f9b9b179affe8b864) 追加翻页并发校验。3 项活动专项测试通过。已处理范围内的记录淘汰不再打断增量导出，仍拒绝影响当前读取范围的截断。未在公网、真实用户账户或商店安装版启用活动表，未纳入 0.5.0-preview.1 草稿。


## 组合筛选和排序 · 2026-12-31

[0459caf](https://github.com/leeguooooo/keytomo-server/tree/0459caf35a2ef42475f5256ca5e1b5c4349cbb08) 在隔离的远端 macOS 目录运行 375 项 Node 测试，全部通过，无跳过。真实终端按附件名和排除条件定位跨库恢复后的登录项，结果没有打印文件名。浏览器验证组合查询、命中数、取消、重置、锁定清空、页面布局、安全设置和扩展模拟弹窗。

检查截图发现窄屏底栏遮挡部分日期输入框。[e3ea1b7](https://github.com/leeguooooo/keytomo-server/tree/e3ea1b7bdfe1e66bc408615d4ede5bff4cf4a5c4) 改为条件区独立滚动。Chromium 在中文 320 像素、日文 390 像素和英文 1024 像素窗口验收筛选及连续 Tab 导航，另重跑网页、三语布局和扩展弹窗回归。以上使用合成条目，未验原生设备或商店版本，未纳入 0.5.0-preview.1 草稿。

## 候选版之后的恢复与诊断测试 · 2026-12-31

- [e0e72be](https://github.com/leeguooooo/keytomo-server/tree/e0e72bef453075a6c0d53c2ba86661b7d4725bff) 在远端隔离目录运行 370 项 Node 测试，全部通过，无跳过。Wrangler 本地 D1 另验证大文件与同名附件、中断、丢失响应和读回核验。内存整库恢复演练覆盖任务、机器授权和恢复通知，核对未完成上传不恢复、旧回执不能改写历史。
- [bfd38bb](https://github.com/leeguooooo/keytomo-server/tree/bfd38bba9fa58eccaf2b592919a7c25a9e681869) 另跑 11 项 Cloudflare 相关测试。以三种语言核对回环服务的部署标识一致提示。常驻服务器诊断只读公开配置和匿名拒绝，确认旧服务未提供响应标识头时仅报告基础检查通过。此 CLI 变更不在 0.5.0-preview.1 草稿中。

## 0.5.0-preview.1 私有草稿 · 2026-12-31

[候选源码 5aa5035](https://github.com/leeguooooo/keytomo-server/tree/5aa5035bbaf193ac2f7836e329042acfd6433837) 由远端 macOS ARM64 隔离目录构建，代表本轮验收时的版本。尚未正式发版或升级公网服务。原生客户端仅使用候选提交中的构建输入，在隔离目录比对 ui、src-tauri、package.json 与打包脚本的 Git 对象标识。构建机使用 Xcode 27.2、Rust 1.101.0，签名和公证在独立签名机完成。

| 范围 | 实测 |
|---|---|
| 草稿 | 初始 10 份产物，后续增加 macOS、iOS 模拟器和 Android 包，共 13 份产物、13 个独立 SHA-256 文件和总清单。逐项比对 GitHub 记录的摘要、大小和上传者。从草稿下载服务器包、两个扩展 ZIP、安装脚本、各自的校验文件和总清单并核对原始字节。 |
| CLI | 六种架构的二进制头、Windows 启动器 CRLF 已检查。Apple Silicon CLI 用临时 HOME 安装，运行自带 Node 24.24.0。通过 bwu 入口运行伪终端测试，覆盖迁移、跨库恢复、定时与一次性任务、交互授权与取消。其余五种架构没有在本轮运行。 |
| 服务端 | 解压服务器包，检查版本和提交号。以临时配置运行官方 bw 2026.11.2 与旧版 bwu 0.12.9，重新验证下文的三端互通。浏览器使用解压后的网页与临时数据库验证建库、迁移、编辑及锁定。 |
| 扩展 | 对 Chromium ZIP 校验并解压，Chrome for Testing 153.0.8010.12 临时安装。验证登录、锁定、临时站点授权、分步登录、逐字段填充、文档更换拒绝和跨站权限失效。另测模拟弹窗。Firefox ZIP 未在本轮安装，未验证商店发布。 |
| macOS ARM64 | Developer ID 签名，Apple 公证状态 Accepted。附票后上传草稿，重新下载核对摘要、签名、票据和 Gatekeeper。用临时用户目录启动，4 秒后确认进程路径一致，随后由测试退出。未验证 Touch ID 或真实账号登录。 |
| iOS 模拟器 | 原生解密、来源判断、通行密钥数据布局和允许列表合成测试通过。安装到独立 iPhone 17 模拟器（iOS 27.2），核对宿主与凭据扩展标识、版本、平台和二进制摘要，首次启动和重启后各检查 10 秒。因共享机器负载上升，在 iPhone 验收后清理阶段中断，已确认无残留模拟器进程及临时设备目录。iPad 未运行。草稿下载的模拟器包与测试文件完全一致。不能安装到真机，不代表 TestFlight、Face ID 或系统填充验收。 |
| Android ARM64 | 在隔离目录使用 JDK 17、NDK 28.2.13676358 和临时 Rust 工具链构建，检查最终 APK 合并清单、服务权限、选择页可见性、系统备份、明文流量和二进制架构。使用已有预览密钥签名。草稿下载件与本机签名件逐字节一致，apksigner 校验证书指纹与旧版一致。没有安装到手机或模拟器，不代表 Google Play 审核或真机填充通过。 |

上述结果仅针对合成数据。后续提交、独立安全审计、真机、商店和真实数据迁移均需单独评估。

### 从 0.4.1 升级到 0.5.0 的公网演练

在个人 Cloudflare 账户下创建临时 Worker、D1 和通知实例。部署前核对两个私有草稿中服务端压缩包的摘要与 RELEASE。以 4d2602d 建立合成库，上传文件、归档一条笔记并创建历史版本。在相同主机和 D1 上用 5aa5035 升级。没有改动常驻服务或官网。

- 验证原条目的 ID、密码、附件、归档和升级前的历史版本。旧客户端继续编辑，新客户端回退版本，旧客户端可以读回并解密升级后创建的文档。
- 一次提交四个文件，包括 1 MiB 随机数据、空文件和两个同名不同内容的文本。旧客户端编辑后，新客户端读回并核对。复制生成独立密钥。模拟中断第二次上传时没有新条目，模拟提交成功后丢失回执时重新预览识别出完整副本。未测试多用户并发峰值和超大批量恢复。
- 合成团队成员可读取明确授权的变量。重置访问后原会话、成员和分享链接失效，所有者重新登录仍能读取原变量和授权记录。删除测试账号后确认服务恢复为未初始化。清理后通过账户资源列表确认临时 Worker、D1 和本次创建的通知命名空间均已移除。

## 1PUX 跨库恢复后的三端互通 · 2026-12-31

[提交 0c31900](https://github.com/leeguooooo/keytomo-server/tree/0c319008f08e31f2112c422259c75c1127edbade) 在 macOS ARM64、Node 26.12.0 测试，使用回环服务、临时目录及独立合成账号。核对了官方 Bitwarden CLI 2026.11.2 与 bitwarden-use 0.12.9 的发行包摘要，以及旧版 CLI 和代理的代码签名。配置测试确认美国、欧洲、自托管配置分开，原有两份合成配置保持不变。

- 从合成 1PUX 导入登录项、二进制附件和中文名空文件。导出加密备份，在另一套密钥下恢复，再次预览识别重复。官方 CLI 编辑备注后 KeyTomo 解密核对两份附件、隐藏字段、分区和密码。
- 旧版 bwu 默认隐藏文件名，明确选择后可列出和下载，两份文件与源字节一致。修改用户名后，KeyTomo 和官方 CLI 均读到更新。旧版上传演练未改版本，确认上传后新客户端拒绝过期写入。刷新后编辑、下载、只移除新增文件，三端仍保留原两份附件。
- 官方 CLI 的附件下载仍要求 Premium。测试未更改账户权益。这里验证的是本地源码服务上的指定客户端，未覆盖全部官方应用、云服务或商店版。

## 开发分支 1PUX 条目附件 · 2026-12-31

[提交 0f07c57](https://github.com/leeguooooo/keytomo-server/tree/0f07c57d5484ab7e8696e5d99fb597bd787cbdcc) 在隔离的远端 macOS 目录运行 369 项 Node 测试，全部通过，无跳过。解析器使用独立 ZIP 测试构造器，CLI 与 Chromium 使用 Python zipfile 生成的合成 1PUX v3 文件。

- 验证登录和笔记附件、文档带额外文件、同名不同内容、空文件、跨条目重复引用、缺失文件、错误长度、通行密钥和未引用图标。另验证预览被修改、锁定重登、旧服务端和提交成功后丢失响应。
- 网页预览分别统计附件和文档，确认后从目标库下载并核对合成登录项的附件。CLI 验证 Apple CSV 和 1PUX 导入、重复预览与加密备份跨库恢复。扩展构建、模拟弹窗、浏览器安全与语言切换回归通过。
- 未读取真实密码库，未使用真实客户端生成的导出样本。不能据此推断所有导出变体兼容。限制见[迁移说明](../MIGRATION.zh-CN.md)。

## 开发分支多附件恢复和复制 · 2026-12-31

[提交 6fa2a1c](https://github.com/leeguooooo/keytomo-server/tree/6fa2a1cbfaaea7a31dd4e12235f484dbb14e199b) 在远端 macOS、Node 26.12.0 隔离目录通过 366 项单元测试，无跳过。使用合成数据，未升级生产服务。

- 内存 SQLite 覆盖第二个文件上传中断、触发器跳过写入、提交响应丢失、同名重复与空文件、会话失效、切换目标库、旧服务端拒绝、特殊文件名和单条 257 个小文件。读取条目和附件元数据使用同一快照。遇到不相关的大文件时不下载内容。
- 首轮 Wrangler 本地 D1 在多附件提交时返回 409。取消依赖数据库驱动的变更计数，改为事务内核对文件集合并按实际提交结果读回。第二轮以两份文件验证创建、解密、空文件、条目版本和删除，另通过迁移、MFA 与会话失效测试。未验证公网 D1 大批量上传。
- CLI 伪终端运行 Apple CSV 和 1PUX 导入、加密备份、跨库恢复、两个附件名及重复预览检查。Chromium 回归覆盖导入、锁定、账户删除、安全设置和三语切换。浏览器回归未逐项重复终端恢复演练。

## 临时安装的 Chromium 扩展 · 2026-12-31

在远端 macOS ARM64 使用 Playwright Core 1.63.0、Chrome for Testing 153.0.8010.12 和全新配置目录，加载 c654e02 的未打包 MV3 扩展。[验收脚本 7f8e76b](https://github.com/leeguooooo/keytomo-server/tree/7f8e76bb41a66290e720444d65551d3ab8e6f8b2)与实际执行文件的 SHA-256 一致。按[隔离验收](../EXTENSION.zh-CN.md)可以复跑。

- 登录临时服务、读取合成条目、锁定清屏通过。扩展操作触发前无法读取测试站地址，即使提供已知地址也不能填入。触发后用真实脚本接口完成账号、密码和动态码分步填写。跨站后权限失效。
- 同地址重新加载、确认前把账单用途改为收货、重复使用同一许可均拒绝。分别填入卡号和地址后安全码字段仍为空。
- 首次调试把页面 ID 传给浏览器操作，浏览器拒绝。改为同一浏览器上下文与测试网址下唯一的标签 ID 后通过。测的是安装模块与真实浏览器 API，未验证商店下载、实际快捷键、用户在真实弹窗内逐次点击或其他浏览器。

## 开发分支扩展逐字段填写 · 2026-12-31

[提交 a7aca85](https://github.com/leeguooooo/keytomo-server/tree/a7aca85977bbe4ae7f8441c010f122a943f08b67) 在隔离的远端 macOS 目录运行 354 项 Node 测试，全部通过，无跳过。Chrome、Firefox、Safari 扩展目录构建成功。Chromium 使用合成表单核对银行卡、收货地址、已有值、遮挡、重复目标、跨来源提交和非 POST 拒绝。模拟扩展 API 的窄屏弹窗覆盖取消、单字段确认、地址与卡号切换、证件字段排除。语言切换、编辑器、导入、锁定和安全设置浏览器回归通过。

首轮测试从账号详情直接寻找已隐藏的卡片列表，超时后按窄屏实际交互加入返回步骤。安装后的临时站点权限和同一网址更换文档拒绝另有 [Linux 验收用例](../test/extension-steps.mjs)，本轮未执行。浏览器目录构建和模拟弹窗均不能证明商店安装版、原生支付框或 Safari 扩展已通过验收。

## 开发分支定时授权 · 2026-12-31

以下均使用临时目录、合成账号及隔离的本机服务。没有升级公网服务，没有操作真实密码库。独立安全审计、原生客户端签名、成品安装和商店审核仍需单独验证。

- [81ea89f](https://github.com/leeguooooo/keytomo-server/tree/81ea89fec16530380683a8896696fc268332f8e4) 在远端 macOS、Node 26.12.0 上通过 348 项单元测试。Wrangler 4.151.3 本地 Worker 与 D1 验证并发领取只有一次扣次、重复启动被拒、回执可查及成员组变更阻断。原库恢复演练核对事务回滚、并发完成仅一次、会话撤销、MFA 和条目密钥不变。Chromium 覆盖团队成员与所有者、定时授权撤销和回执丢失。伪终端覆盖批准、取消和输出抑制。
- [861bf19](https://github.com/leeguooooo/keytomo-server/tree/861bf198261abb616979a475e693fdf4f0ec5724) 在同一远端重新运行 351 项单元测试，全部通过，无跳过。新增 202 条授权跨页离职核对、超时启动拒绝、三语区分成员链接和机器交付。使用真实 CLI 进程签发授权，再关闭输入执行固定程序，核对额度和回执。浏览器验证附件、MFA、撤销设备、一次性恢复、锁定和中英日布局。扩展完成构建，合成表单和模拟弹窗验证通过，未使用商店安装版。

## 0.4.1-preview.1 私有草稿 · 2026-12-31

[草稿对应源码 4d2602d](https://github.com/leeguooooo/keytomo-server/tree/4d2602d587123b55916f2050e641bf14021ab500)。仅用于合成数据。清单包含 17 件产物，各有独立校验文件。下列记录不代表正式分发、完成独立审计或允许迁入真实库。桌面和移动应用的内部版本仍是 1.0.0。

| 范围 | 实际验证 |
|---|---|
| 构建 | [打包](https://github.com/leeguooooo/keytomo-server/actions/runs/52825183742)通过 257 项 Node 测试、终端输入保护和 Linux 旧版安装升级检查。[综合回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52824673847)覆盖同一产品代码，含双标签锁定、CLI 引用的拒绝和单次授权、分步登录、官方 Bitwarden 扩展和 CLI。 |
| CLI 安装 | [Linux 与 Windows](https://github.com/leeguooooo/keytomo-server/actions/runs/52825515486) 均覆盖 x64 和 ARM64。Windows 检查解压、CPU 架构、入口、PIN 和英文口令，未覆盖交互式登录和模板文件。Mac 首轮读取到预期内容后超时。改为读完伪终端剩余输出再判断退出，[Intel 和 Apple Silicon](https://github.com/leeguooooo/keytomo-server/actions/runs/52826455339) 从同一草稿重装后通过，含 Apple 密码 CSV、1PUX 和 bwu 引用。 |
| 兼容性 | [旧版 bwu 和官方 Bitwarden CLI](https://github.com/leeguooooo/keytomo-server/actions/runs/52825664910) 使用下载的服务端包双向读写合成条目。[Edge](https://github.com/leeguooooo/keytomo-server/actions/runs/52825646477) 与 [Brave](https://github.com/leeguooooo/keytomo-server/actions/runs/52825964924) 使用打包的扩展，验证登录、读取、锁定。Brave 另用快捷键临时授权，实测三步填入和拒绝已变化的页面。 |
| 桌面 | [Windows x64 NSIS 与 Linux x64 DEB](https://github.com/leeguooooo/keytomo-server/actions/runs/52825324078) 安装成功，确认窗口可见，均未签名。[Mac Apple Silicon](https://github.com/leeguooooo/keytomo-server/actions/runs/52826958095) 使用签名 ZIP，核对 Developer ID、公证附票、Gatekeeper 和启动。 |
| Android | [Android 15 模拟器](https://github.com/leeguooooo/keytomo-server/actions/runs/52827403216)从草稿重新下载预览签名 APK 并核对摘要与签名。使用隔离的临时 HTTPS 服务和合成账号，确认自动填充选择器显示预期证书、取消不填、证书不符的条目被排除，并在确认后正确填入账号和密码。未在真机验证此构建。 |
| iOS | [模拟器](https://github.com/leeguooooo/keytomo-server/actions/runs/52826958095) 安装后检查凭据提供扩展及应用进程，未证明真机 Face ID、Safari 填充或审核结果。 |

在一次性 Cloudflare 个人测试部署中，先安装 705c30f 的服务端包，创建合成库、附件和归档，再原地升级到 4d2602d 的服务端包。对两份下载包都校验了摘要与 RELEASE。验证旧客户端修改、新客户端恢复历史、旧客户端读取新建文档、团队成员读取指定变量。重置访问后旧会话和成员访问返回 401，旧分享链接返回 404，所有者重新登录仍能读取原条目和变量。删除合成账号后确认 Worker、D1 和关联通知命名空间已清理。

## 0.4.0-preview.1 草稿 · 2026-12-31

[候选源码 705c30f](https://github.com/leeguooooo/keytomo-server/tree/705c30f6ce04419841800b0ee732f5f3a08d812b) 仍只用于合成测试。以下是开发和安装记录，不能作为独立安全审计、线上部署或应用商店发布的证明。

- [综合回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52800993427)通过 141 项 Node 测试，另验证伪终端交互、D1 本地迁移、会话撤销、归档与回收站、附件恢复、账户删除、三语浏览器界面、Chrome 扩展、官方 Bitwarden CLI 和官方 Chrome 扩展互通。Rust 依赖公告检查通过。Firefox 161 临时安装成功，使用一次性本机库验证创建、保存、锁定、重启页面和解锁，未验收 Firefox 真实站点填充。
- [打包](https://github.com/leeguooooo/keytomo-server/actions/runs/52800974923)后从私有草稿[重新下载](https://github.com/leeguooooo/keytomo-server/actions/runs/52801392827)。macOS 与 Linux 在 ARM64 和 x64 上安装运行，检查兼容入口并使用隔离库走终端流程。Windows 两种架构均验证下载摘要、运行时架构、三个命令入口和 PIN 生成。未验证 Windows 登录、原地升级和本机程序授权。
- [桌面构建](https://github.com/leeguooooo/keytomo-server/actions/runs/52801014730)验证 Windows x64 NSIS 安装和窗口句柄、Ubuntu 24.04 x64 DEB 安装和 X11 可见窗口。两平台均运行了本地 URL 导航检查。两包均未签名，未做真实设备端到端交互。
- 旧版客户端的永久删除语义保持不变。新服务端要先更新数据库脚本，归档与回收站不包含在常规加密导出中。团队功能仍为单用户部署上的权限演示。

[Mac 与 iOS 模拟器](https://github.com/leeguooooo/keytomo-server/actions/runs/52803514636)重新下载了草稿包。Mac 验证 Developer ID、Apple 公证附票、Gatekeeper 和进程启动。iOS 模拟器安装成功，凭据扩展存在，启动进程存活。未以此替代真机录屏、Face ID 或正式商店验收。

[Edge 158](https://github.com/leeguooooo/keytomo-server/actions/runs/52802912175)使用全新配置安装候选扩展，登录、读取和锁定成功，模拟弹窗验证了选定账号和手动填入。[旧版兼容检查](https://github.com/leeguooooo/keytomo-server/actions/runs/52802933841)使用草稿服务端和合成库，验证官方 Bitwarden CLI 与 bwu 双向读写。

### Android 候选包

[自动填充验收](https://github.com/leeguooooo/keytomo-server/actions/runs/52809174521)从草稿下载原预览证书签名的 1.0.0 ARM64 APK。Android 15 隔离模拟器显示登录页，选择器识别了合成应用的签名。取消后两栏没有收到输入；第二轮使用独立 Cloudflare 测试库，错误证书的账号没有出现，确认后测试表单的两栏均匹配。合成 Worker、D1 和关联通知命名空间已清理。

[此前一次运行](https://github.com/leeguooooo/keytomo-server/actions/runs/52807735453)确认后两栏仍为空。测试表单改为等系统弹出提示，仅在仍有焦点且未显示提示时请求一次手动填充，并在重新启动表单前调整屏幕密度。APK 未变。通过记录只证明本次模拟器路径，不能推断之前现象的唯一原因，也不能替代 Android 真机复测。

### 0.4.0 候选版隔离恢复

使用草稿包中的服务端在个人测试账户创建独立 Worker 和 D1，只写入合成数据。导出时间为 2026-12-30 17:55:32 UTC。数据文件 SHA-256 为 `27e9e58e59329b34b2a4ad035cc04f2de1fec768bd3b272b1229e5304b37d52b`。文件及临时资源已清理，不提供下载。

导出后导入同一版本的内存数据库，未回写云端。错误的 PEPPER 无法登录。使用匹配的部署材料后，核对 3 条活动记录、1 条归档、1 条回收站、1 个文件夹和 3 个附件的解密内容。旧会话、下载票据及通道记录均为零。这个候选版本还没有逐条版本记录。后续版本的历史恢复另见[本机演练](../BACKUP.zh-CN.md)。

## 0.4.0 候选打包之后的回归

- [多网址编辑](https://github.com/leeguooooo/keytomo-server/actions/runs/52803203982)、[副本与附件](https://github.com/leeguooooo/keytomo-server/actions/runs/52803855182)、[登录地址选择](https://github.com/leeguooooo/keytomo-server/actions/runs/52804306064)分别通过对应提交的回归。
- [95b7c36](https://github.com/leeguooooo/keytomo-server/actions/runs/52805187570) 通过版本历史、客户端还原、临时放大显示和 D1 本地检查。[396f19d](https://github.com/leeguooooo/keytomo-server/actions/runs/52805799025) 的 159 项自动化测试和集成流程通过。
- 407db59 另用一次性 Cloudflare 部署验证分享页面与源文件一致、响应头禁止外部嵌套及发送来源信息。一次性链接的四个并发领取请求返回一次成功和三次 404。核对解密内容、提前撤销、版本还原和测试账户删除后，已回读确认临时 Worker、D1 与通知命名空间不存在。仅覆盖单个测试部署。

[407db59 的综合回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52809343191)通过 170 项 Node 测试。浏览器另验证了按字段分享、打开页面不消耗次数、领取后清屏和重开已用链接被拒绝。真实 D1 临时实例与 CI 的本地 D1 分开记录。上述回归不能替代独立安全审计。

### 团队访问

- [511d693 浏览器与本地 D1](https://github.com/leeguooooo/keytomo-server/actions/runs/52811379205) 使用全新所有者和独立成员页面，核对邀请、变量授权、解密和撤销。另用受控响应核对页面失焦、切换时的迟到数据、自动清除和中英日三种语言。
- e96216e 在独立 Cloudflare Worker 和 D1 上核对了未授权成员不可见、担保人撤销后访客不可领取、换版后旧版本不能删除新资源、删除后保留领取记录及所有者注销。所有数据均由测试生成。随后核对临时 Worker、D1 与通知命名空间已不存在。
- 这里的成员身份是链接凭据，不代表实名、企业账号或 SSO。交付表示服务端在请求中放行过密文，实际收件人及后续复制情况不可知。测试不能代替独立安全审计。

### 后续团队审计、账户重置和升级

- [授权变更回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52813870883)包含 200 项自动化测试、D1、伪终端和浏览器流程。另用临时 Worker 核对 7 条授权变更、2 条密文交付和删除后的分页续取。没有把授权或密文交付当作实际阅读证明。
- [访问重置回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52815754285)包含 207 项自动化测试，覆盖已撤销成员不占用有效名额、异常回执、本机锁定、事务回滚和旧快照恢复。真实部署的恢复操作仍须由管理员在隔离期间确认。
- 在临时 Cloudflare 环境从草稿服务端 705c30f 升级到 823f16f。核对原登录项、加密附件和归档，旧客户端写入后由新客户端还原历史，新版一次写入文档并由旧版解密。确认重置后旧会话和成员访问返回 401、临时分享返回 404，重新登录仍能读取原变量。注销合成账户后清理临时资源，确认 Worker、D1 和通知命名空间均已移除。
- 更早一次升级到 8d2e8c4 时，在旧客户端写入后查询版本返回过 404。重测使用另一提交，在新部署就绪后再等 65 秒并复核部署标识。上次的原因未定位，不据此承诺所有节点同步完成。

### 读者组

[15e0f18](https://github.com/leeguooooo/keytomo-server/actions/runs/52818994463) 通过 235 项 Node 测试及单独的 D1、浏览器、终端和 Bitwarden 互通检查。覆盖直接授权叠加组授权、多个组共享变量、旧版本拒绝、成员过期、担保失效、缺少授权来源时拒绝读取，以及更新失败时回滚。

独立临时 Cloudflare 部署使用 3 个合成成员、2 个组、2 个变量。撤销担保人后，使用撤销前的组快照请求删除，服务端返回 409。核对组和变量均未改动，刷新后再次确认删除，另一组保留的独立授权仍能读取，访客被拒绝。验证了两次交付记录和注销，已清理 Worker、D1 与通知命名空间。64 个变量同时换组只在本机合成库验证，未作云端容量承诺。

## 更早的预览验证

2026-12-30 的预览验证使用一次性测试账户。除明确注明外，后端为本机 SQLite 适配器。所有客户端均针对同一个个人库接口测试。

## 0.3.1 界面更新

[本版下载](https://github.com/leeguooooo/keytomo-server/releases/tag/v0.3.1-preview.1) 对应 5da414d。网页、桌面、手机和扩展共用新的密码库界面。未更改数据库结构。官网使用独立域名，密码库保留原入口。切换浏览器来源不会带走登录状态或离线快照。

- [功能与安全回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52759800492) 通过 84 项自动化测试和独立集成检查。使用临时密码库分别验证中文、英文和日文页面，覆盖 320、360、390 和 1240 像素宽度，检查密码输入、遮挡、列表、详情、编辑、锁定及离线资源。截图使用虚构数据。
- [安装包检查](https://github.com/leeguooooo/keytomo-server/actions/runs/52760940774) 从草稿下载 CLI，验证 macOS 与 Linux 的 ARM64 和 x64 版本。macOS 桌面包为 Apple Silicon 版本，Developer ID 签名与公证通过，附票后重新解压并通过 Gatekeeper，在独立 HOME 下启动。
- [Edge 发布包回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52765209051) 从发布页下载扩展并在独立浏览器配置加载和填入合成表单。
- [签名 Android APK](https://github.com/leeguooooo/keytomo-server/actions/runs/52764505043) 使用原预览证书。先前针对 0.2.1 的小米真机测试不能代表这一版的实机结果。
- iOS 0.3.1（2）经 Apple 处理后已进入内部 TestFlight 组。复核了主应用和凭据扩展的签名、团队、自动填充与测试权限。未确认受邀设备安装、Face ID 和硬件通行密钥。

## 0.3.0 迁移预览与官网

[发行包](https://github.com/leeguooooo/keytomo-server/releases/tag/v0.3.0-preview.1) 对应 f53af71。新导入入口位于网页、扩展和 CLI。已安装的旧版桌面应用、Android 包和 iPhone TestFlight 不会随服务端升级自动更新界面。

- [83 项自动化测试及集成回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52752847572) 验证 CSV 与 1PUX 解析、格式上限、损坏文件拒绝、来源识别、预览取消、加密保存、重试和去重。浏览器实际解压了合成 1PUX，并在重新登录后读回密码。未读取用户密码库、钥匙串数据库或真实导出。
- [四平台安装验收](https://github.com/leeguooooo/keytomo-server/actions/runs/52753628221) 在 macOS 和 Linux 的 ARM64、x64 环境验证 Apple CSV 和 1Password 1PUX 导入。Linux x64 另验从 0.2.3 升级。 [Edge 发布包验收](https://github.com/leeguooooo/keytomo-server/actions/runs/52754037985) 验证加载、登录、锁定和填充。
- [官网回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52755281194) 在 Chromium 中覆盖三种语言共 15 个页面，检查 320、390 和 1440 像素宽度、切换锁定场景、迁移演示、结构化数据和分享图片。发布后回读静态资源、[站点地图](https://keytomo.leeguoo.com/sitemap.xml)、[抓取规则](https://keytomo.leeguoo.com/robots.txt) 与 [llms.txt](https://keytomo.leeguoo.com/llms.txt)。官网无密码库接口。搜索排名、实际收录和生成式搜索引用尚未验证。

## 0.2.3 发布包验收

[0.2.3 预览版](https://github.com/leeguooooo/keytomo-server/releases/tag/v0.2.3-preview.1) 对应 385dc9e。验收脚本从发布页下载归档，隔离本机配置，仅使用合成账号。移动端和 macOS 桌面应用沿用下方单独列出的版本。

| 验收项 | 结果 |
| --- | --- |
| [原版 bwu 0.12.9 和 Bitwarden CLI 2026.11.2](https://github.com/leeguooooo/keytomo-server/actions/runs/52731677828) | 在 macOS ARM64 上校验两个 CLI 包的摘要及 bitwarden-use 和代理的代码签名。使用美区、欧区、自托管选项创建三个独立配置，原 bwu 和 KeyTomo 配置均保持不变。没有登录这三个外部服务。 |
| [同一条目交替编辑](https://github.com/leeguooooo/keytomo-server/actions/runs/52731677828/job/163202519497) | 在发行包启动的临时本地库中由 KeyTomo 创建登录项，原版 bwu 修改用户名，官方 CLI 同步后再次修改。KeyTomo 读回新用户名，bwu 重新同步后读回原密码。 |
| [Edge 扩展](https://github.com/leeguooooo/keytomo-server/actions/runs/52731166337) | 解压已发布的扩展包，在独立浏览器配置中验证解锁、读取、锁定以及合成表单。 |
| [四种安装包](https://github.com/leeguooooo/keytomo-server/actions/runs/52729750976) | macOS、Linux 的 ARM64、x64 均验证了 CLI 安装、三语、文件夹、附件与跨库恢复。Linux x64 还验证了从 0.2.2 升级保留旧配置。 |
| [发布提交回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52728876765) | 69 项自动化测试和独立集成步骤通过。未进行第三方安全审计。 |

## 0.2.3 部署确认

- 在独立公网 Worker 和 D1 上，用 0.2.0 服务端包建库并写入合成登录项、多语言文件夹和两份二进制附件。验证加密备份后，以原配置原地升级到 0.2.2，数据库 ID 保持一致。
- 旧部署脚本只核对协议和注册状态。升级后第一次提交有效附件编辑仍返回 409，稍后重试成功。未记录当时响应的部署版本，不能确认该次冲突的唯一原因。
- 使用本版部署脚本和 Worker 连续升级两次，每次都确认新的公开标识，随即用兼容接口提交重新加密的条目和附件元数据。缺失附件、无效文件夹和旧版本被拒绝，合法修改生效。新旧 KeyTomo 客户端都能读回相同的两份二进制内容。公网测试使用合成协议请求，官方 CLI 测试独立在本地 HTTPS 服务执行。
- 已移除本地临时数据、Worker、通知命名空间和 D1。资源清单与创建前一致，临时地址返回 404。该测试未覆盖全球所有边缘节点或免费额度上限。

## 0.2.2 命令行与服务端

[官方 CLI 2026.11.2 分项测试](https://github.com/leeguooooo/keytomo-server/actions/runs/52726707241/job/163185718355) 使用独立 HOME 和本机 HTTPS 测试库。确认双方创建和解密文件夹，官方 CLI 读取并修改笔记、银行卡、身份条目及其文件夹，KeyTomo 读回核对。编辑带附件的登录项后，KeyTomo 下载的二进制内容仍与原文逐字节一致。官方 CLI 仅验证了附件名，下载受 Premium 限制。该次运行中的 D1 测试因测试变量重名而未启动，完整回归结果见本版发布页。

## iPhone TestFlight 0.2.0（1）

内部测试版由 v0.2.0-ios.1 的 ARM64 包生成。分发前将宿主和扩展的构建号统一为 1，使用不透明的 1024 像素图标重新编译资源目录，分别核对分发签名、应用标识、自动填充权限与 TestFlight 权限。Apple 校验通过，构建处理完成并进入内部测试。已验证测试组关联、邀请状态和中英日三语测试说明。未开放外部测试，未提交 App Store 审核。未确认真机安装、系统填充和通行密钥交互。

[后续独立构建检查](https://github.com/leeguooooo/keytomo-server/actions/runs/52744733338) 在 3d54c8d 验证了编译后的图标不含透明通道，宿主与凭据扩展的目标平台均为 iphoneos。

## iPhone 未签名构建

[真机架构构建](https://github.com/leeguooooo/keytomo-server/actions/runs/52737292948/job/163221486110) 在 f0d22f4 生成未签名 IPA。解包后，KeyTomo.app 与 KeyTomoAutoFill.appex 均通过 ARM64 和 iphoneos 检查。此作业为 check-only，没有上传 IPA。

[iPhone 开发包](https://github.com/leeguooooo/keytomo-server/releases/tag/v0.2.0-ios.1) 由隔离的 macOS 构建机从 25e1581 生成，原生输入与上述构建相同。使用 Xcode 27.2、Rust 1.101.0 和 Tauri CLI 2.13.1。GitHub Actions 临时产物额度已满，归档通过独立构建取回。已验证发布标签、摘要、主应用与扩展的标识和平台，并从发布页重新下载比对 IPA。[发布提交回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52741099809) 通过 69 项测试及集成检查。没有验证开发签名、设备安装、系统凭据选择器或 Secure Enclave。

## Android 16 真机填充

使用小米 2409BRN2CL、中文系统界面和 0.2.1 的签名 APK，核对了 APK 的发布摘要及预览证书。目标为本地生成、独立签名且没有网络权限的 [测试表单](../test/android/PreviewLogin.java)。密码库为临时 0.2.3 Cloudflare 服务，仅有两条合成登录项。

1. 首次请求没有出现可选项，系统记录了填充请求超时。打开 KeyTomo 后重新发起请求，系统显示目标应用的选项。选择页上的包名和 SHA-256 与测试包一致。
2. 取消后用户名和密码均为空。再次发起，证书不匹配的条目未出现在候选列表。确认后，测试应用逐项比较用户名与密码，两项都匹配。
3. 在 KeyTomo 后台进程已退出的情况下重新发起，系统再次显示入口和正确签名，取消后仍未填入。未确定首次超时的唯一原因。
4. 系统设置和活动服务均已切回原提供方。已卸载两个测试包、清理临时签名密钥和合成账号。临时 Worker、通知命名空间、D1 已删除，资源清单恢复，临时地址返回 404。

该结果只覆盖一台手机和一个原生表单。没有进行生物识别、通行密钥签发、网页填充或真实账号登录。

## 0.2.1 Android 补丁

[签名 APK](https://github.com/leeguooooo/keytomo-server/releases/tag/v0.2.1-android.1) 对应 002b3dc。服务端仍使用 0.2.0-preview.1。[兼容与安全回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52714919772) 通过 65 项测试以及浏览器和服务端集成检查。

- [首次运行](https://github.com/leeguooooo/keytomo-server/actions/runs/52721044953/job/163166635095) 未显示填充入口。日志显示测试表单于 09:30:04 启动，系统直到 09:30:10 才将活动服务切换到 KeyTomo。当时脚本只等待 3 秒，读取设置值无法确认系统已完成切换。
- [同一版本重跑](https://github.com/leeguooooo/keytomo-server/actions/runs/52721044953/job/163170963139) 在 Android 15 模拟器上通过。测试先校验发布包摘要和目标应用签名，取消后两栏保持为空。随后从临时 Cloudflare 实例读取两个合成条目，选择页排除了证书不匹配的条目。用户确认后，测试应用验证用户名和密码都与预期一致。
- [修正等待条件后](https://github.com/leeguooooo/keytomo-server/actions/runs/52724176345/job/163177160301)，第 5 次检查确认系统已绑定 KeyTomo，再启动表单，成功核对目标证书并验证取消后未填入。此次只测选择页和取消，未重复执行联网填充。
- 已移除本次临时 Worker、通知命名空间、D1 与本地测试文件。数据库清单与创建前一致，临时地址返回 404。该测试没有在真机执行，也未覆盖生物识别或通行密钥。

## 0.2.0-preview.1 发布后验收

标签指向 e61061e。发布版测试只使用一次性合成数据。以下记录不包含任何账号密钥或可重用令牌。

| 验收层 | 通过项 | 边界 |
| --- | --- | --- |
| [安全与兼容回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52703831685) | 65 项测试、两设备撤销、改密和恢复码、三语、备份、RustSec、浏览器及官方客户端 | 第一方回归，未做第三方独立审计 |
| [实际发布包](https://github.com/leeguooooo/keytomo-server/actions/runs/52704881917) | macOS 签名、公证和启动，iOS 模拟器安装、扩展嵌入及进程存活，Android 模拟器安装和登录页可见 | 不覆盖硬件授权 |
| [Microsoft Edge 158.0.4370.45](https://github.com/leeguooooo/keytomo-server/actions/runs/52706738379) | 发布包摘要校验、安装、登录、读取测试条目、锁定及合成表单 | 未在真实第三方网页输入密码 |
| [升级](https://github.com/leeguooooo/keytomo-server/actions/runs/52704627552) | Linux x64 CLI 从上一版安装包升级，保留账户、部署目录和旧 bwu | 非全部架构实机 |
| 公网 Worker、D1 与通知实例 | 使用发布的服务端压缩包在隔离的个人账户资源中创建服务，初始化、双会话、加密文件夹和附件、两步验证、恢复码、服务诊断通过。重新部署同一版本后保留会话、条目、文件夹与附件。TLS WebSocket 收到类型 5 的更新通知 | 没有测试免费套餐上限或休眠后的长时间重连 |
| 小米 2409BRN2CL，Android 16 | 已签名 APK 冷启动、登录公网库、同步另一端的修改、条目和附件数量显示、远程撤销后回到锁定页。该次观察约 22 秒 | 未在系统设置启用凭据提供方，未执行真实生物识别或通行密钥注册 |

清理确认：测试 APK 已卸载，设备回到先前应用。临时 Worker、通知命名空间与 D1 均已删除；部署前后数据库集合一致，临时地址返回 404，本机临时密钥和合成账号数据已移除。

## 基础回归覆盖

| 验证对象 | 实测内容 | 仍未覆盖 |
| --- | --- | --- |
| 服务器 | 首位所有者、错误口令、令牌轮换和撤销、版本冲突、密文完整性 | 公网部署、配额耗尽、故障切换 |
| Web | 建库、生成、编辑、导入、移动宽度、锁定、重复密码筛选 | 大型密码库性能、无障碍完整性 |
| 断网 | 开启快照后断网重新加载、解锁、确认只读、清除 | 移动 WebView 的后台生命周期 |
| 恢复 | 网页备份、删除单项后补回，CLI 在新库恢复后读回原密码 | 完整服务灾备、并发恢复 |
| KeyTomo 扩展 | Chrome for Testing 160 使用新配置加载、解锁、读取和锁定。合成页面验证同源填充和拒绝条件 | 多步登录和真实站点填充 |
| Bitwarden Chrome 2026.11.3 | 独立桌面 Chrome 配置登录，读取密码、编辑用户名、读回网址和密码 | 真实设备后台推送和公网通知 |
| Bitwarden CLI 2026.11.2 / bitwarden-use 0.12.9 | 登录、同步、交替编辑同一登录项后解密，核对版本冲突处理 | 所有高级命令 |
| macOS | ARM64 Rust 编译、导航限制和模拟钥匙串交互 | 真实指纹、系统自动填充 |
| iOS | ARM64 模拟器应用构建 | 真机授权、签名、启动和同步 |
| Android | ARM64 APK 编译及预览签名校验 | 安装、系统填充和实机验收 |

## 0.1.0 预览版验收

- [综合验收](https://github.com/leeguooooo/keytomo-server/actions/runs/52699684791) 覆盖 58 项自动化测试、三语界面、五类条目、命令行授权及取消、真实浏览器扩展加载与官方登录项回写。使用 Wrangler 本地运行时复验 D1 重复迁移、文件夹、加密附件、双重验证、单次恢复码、退出其他设备及主密码更换。未连接生产库。
- 官方 Chrome 扩展通过 TLS 和 WebSocket 测试桥接收另一客户端新增的测试记录，随后编辑原条目并核对网址、密码和用户名。桥接模拟了 Durable Object 的生命周期。未在 Cloudflare 公网上验证休眠与重连。
- RustSec 检查了锁定的 380 个 Rust 依赖，未报告已知漏洞。依赖检查和第一方测试不构成独立安全审计。
- [原生构建](https://github.com/leeguooooo/keytomo-server/actions/runs/52698631826) 使用 99146bc。后续通知修复只涉及服务端和测试，原生构建输入保持一致。macOS 包在本机使用 Developer ID 签名，Apple 公证通过，附票后重新解压并通过 Gatekeeper。iOS 为模拟器包，Android 为独立预览密钥签名的 APK。
- 仍需在授权设备上验收 Touch ID、移动系统填充、权限拒绝、跨应用恢复、前后台切换和升级。不要把未实际运行的系统交互当成已经验证。

## 复现

在有余量的开发环境中串行运行。终端测试需要 Unix PTY，官方 CLI 互通测试需要 OpenSSL、bw 和 bwu。所有测试均应使用合成数据。

```sh
npm test
python3 test/terminal.py --account
python3 test/agent-terminal.py
python3 test/legacy-profile.py
BW_BIN=/path/to/bw node test/interop.mjs --bw --bwu
npm run extension
node test/browser.mjs
node test/security-browser.mjs
node test/i18n-browser.mjs
node test/item-browser.mjs
node test/recovery-browser.mjs
node test/extension-browser.mjs
node test/extension-installed.mjs
BW_EXTENSION=/path/to/unpacked-bitwarden node test/official-browser.mjs
```

网页测试需要 playwright-core 和 Chromium，可通过 PLAYWRIGHT_MODULE 和 CHROME_BIN 指定路径。实际扩展加载使用 Chrome for Testing。官方扩展用已解压的发行包和有界面浏览器。无界面模式曾停在加载页。普通测试没有使用个人浏览器配置，未访问真实密码库。

运行 `node test/workerd.mjs` 需要 Wrangler 4.151.3 和 Node.js 24.2+，仅创建临时本地数据。可以用 WRANGLER_BIN 指定命令绝对路径。公网验证前请阅读[部署指南](../CLOUD.zh-CN.md)。

动态验证码遵循 [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238)，测试覆盖标准时间向量和参数拒绝。站点验证码不为密码库本身提供第二因素。

## 0.2.0 候选验收

- [账户与管理命令回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52703348506) 通过 65 项自动化测试。另用两个登录会话验证撤销后旧端同步会清空已解密内容。错误的当前密码不会使正常会话掉线。备份预览显示创建时间，导出前检查兼容客户端文件夹名称能否原样恢复。
- [上一版 macOS 及 iOS 安装](https://github.com/leeguooooo/keytomo-server/actions/runs/52702291036/job/163104371407) 检查了签名、公证、进程启动和模拟器内扩展包。[上一版 Android 安装](https://github.com/leeguooooo/keytomo-server/actions/runs/52703351821) 使用支持 ARM64 的隔离模拟器，验证签名、安装和登录页可见。两项均只验证 0.1.0 预览，不能证明设备通行密钥可用。
- 新版硬件验收还需具备强生物识别的 Android 14+ 设备，或有正式权限的 iOS 18+ 签名设备，并使用允许测试的关联应用和网站。不得使用生产凭据。

### 开发分支的分步登录

[af940d3 的隔离 Chrome 实测](https://github.com/leeguooooo/keytomo-server/actions/runs/52820974750)安装扩展后，先检查未授权时无法访问合成页面，再用快捷键打开扩展取得临时权限。测试从扩展页调用填充函数，逐页核对账号、密码和动态码，并拒绝页面变化后的填充。未自动提交表单。此项未覆盖真实网站、逐次点击弹窗按钮或已送审的商店包。

### 开发分支的生成记录、标签和断网重开

- [d68d4ac](https://github.com/leeguooooo/keytomo-server/actions/runs/52822862566) 通过 244 项 Node 测试，Chromium 覆盖生成后关闭编辑器、重新打开并恢复、手动清空。定向测试覆盖锁定时取消读写、密文篡改、容量不足和过期。
- [c14de20](https://github.com/leeguooooo/keytomo-server/actions/runs/52823372841) 通过 246 项 Node 测试。Chromium 在合成库内批量添加、改名、删除分层标签。第二次写入模拟返回 409，刷新后只有第一项发生变更。
- [f2196cc](https://github.com/leeguooooo/keytomo-server/actions/runs/52824778808) 使用 Linux 网络命名空间，只启用回环接口。Chromium、Firefox 和 WebKit 先在线保存合成登录项和加密快照，再关停整个站点，在新标签页打开缓存，检查错误主密码被拒、正确密码可只读查看、锁定清空界面、删除快照后不能再离线进入。检查了缓存和浏览器存储中的合成明文标记。未重启浏览器，未覆盖 Safari 真机。
- [WebKit 对照实验](https://github.com/leeguooooo/keytomo-server/actions/runs/52824275699) 中，仅关停服务时通过，叠加 Playwright 的 setOffline 后在导航时报内部错误。保留工作流的 emulate_webkit 选项供复现，原因尚未确定。


### Safari 开发构建

[409ae33 的 Xcode 构建](https://github.com/leeguooooo/keytomo-server/actions/runs/52827639675)在 macOS 和 iOS 模拟器目标上均已编译。检查了嵌入的扩展类型、容器标识、网页资源和权限。[8678175 启动检查](https://github.com/leeguooooo/keytomo-server/actions/runs/52827984627)在隔离 Mac 和 iPhone 模拟器中启动了容器，确认进程在 8 秒后存活。未在 Safari 中启用扩展或进行站点填充。仅限开发分支，未包含在 0.4.1 草稿中。

### 0.4.1 草稿之后的条目关联与离线草稿

[614e0f4 回归](https://github.com/leeguooooo/keytomo-server/actions/runs/52830704204)通过 264 项 Node 测试。伪终端将 Apple 密码 CSV 和 1Password 1PUX 导出的合成条目关联，在不同密钥的新库中恢复，核对新的目标 ID，解除关联后重新读取目标。官方 Bitwarden CLI 编辑后保留分区、隐藏字段、关联目标和标识的顺序。浏览器测试覆盖来源反查、归档和回收站中的缺失提示、恢复后重新打开目标。

[d82d4f6 的三引擎隔离测试](https://github.com/leeguooooo/keytomo-server/actions/runs/52831934263)在关闭本机测试服务后验证保存和重开加密草稿、明文显示与清理、丢弃草稿和移除快照。未在真实网站使用账号。

### 编辑器与多窗口回归 · 2026-12-31

- [0137741](https://github.com/leeguooooo/keytomo-server/actions/runs/52833278387) 通过 269 项 Node 测试和浏览器、CLI 综合验收。[三引擎测试](https://github.com/leeguooooo/keytomo-server/actions/runs/52833295891)在 Linux 仅回环网络下运行。[Android 构建检查](https://github.com/leeguooooo/keytomo-server/actions/runs/52832185523)在 6ee109e 验证自动填充组件依赖打包，未安装到真机。
- 后续 GitHub Actions 因预算限制未启动。换用独立的 macOS 临时工作区和合成数据，按 [ae40976](https://github.com/leeguooooo/keytomo-server/tree/ae4097619a96ad5953de425a17ac2ac373441135) 的提交内容运行。首次同步未包含 bin，补齐后 272 项 Node 测试全部通过，无跳过。两个伪终端脚本通过。Chrome 验证了多行凭据原值保留、等待动态码校验时关闭并切换编辑器、同长度历史变更提示、明文显隐、离线草稿重开和冲突确认。另验证了三语界面、条目关联、分享和团队授权。
- [f35b868](https://github.com/leeguooooo/keytomo-server/commit/f35b868c597a8c3ba8047fa250649e915abd8849) 仅修改测试程序。在 macOS 关闭临时站点并验证回环地址拒绝连接，三个引擎都能用新标签页加载、离线解锁、保存并重开草稿、移除快照。未关闭主机外网。另开 Playwright 断网模拟时，Chromium 通过，Firefox 返回 NS_ERROR_OFFLINE，WebKit 报内部导航错误。保留该项未通过的记录。没有以此代替 Safari 真机或安装包验收。

### 个人库恢复演练 · 2026-12-31

[1eca1ca](https://github.com/leeguooooo/keytomo-server/tree/1eca1cacca6f0cdcadac38d83c37f4d88f81fecd) 在隔离 macOS 工作区通过 298 项 Node 测试，无跳过。另用真实伪终端和 Wrangler 4.151.3 本地 Worker、D1 模拟器运行以下两组验收。仅使用合成账号，临时工作区已清除。

- `python3 -B test/recovery-terminal.py` 在独立 HOME 生成权限为 0600 的文件，核对当前代次后移除旧配置，再从空配置恢复。重新登录确认原条目与两步验证，文件已经失效。
- `node test/workerd.mjs --recovery` 先执行两次数据库迁移。测试专用触发器在恢复事务删除分享时引发预期错误，服务返回 500，原会话、恢复登记和分享仍有效。解除故障条件后并行递送两份相同的完成请求，分别返回 200 和 401。新密码与下一轮动态码可登录，旧会话失效，核对原条目 ID、内容及条目密钥不变。

随后另行运行了同邮箱删除重建期间的流式完成请求测试，旧请求被拒绝，新建库保持可用。此项不计入上述 298 项。

这些结果未覆盖公网、真实生产 D1、多地区并发或独立通知。恢复功能限显式启用的回环测试服务。尚未通过独立安全审计，也不在 0.4.1 预览草稿中。详见[原库恢复演练](account-recovery-design.md)。

### 恢复提醒与本机安全建议 · 2026-12-31

[2ba2945](https://github.com/leeguooooo/keytomo-server/tree/2ba2945c4a8732060bf23c213a7aa3d22ba4c389) 在隔离 macOS 工作区通过 308 项 Node 测试。另用本地 D1 模拟器验证事务回滚时不留下恢复完成记录，两份并发提交只有一次成功。重新登录后，记录包含两次动态码授权和一次完成。独立收件箱演练在新密码登录前已经收到提醒，重启后只显示三条原始事件。测试另覆盖重试、缺失的数据库触发器、已失效的套接字、换账号和丢失回执。接收端回执无法证明用户已经阅读，未向真实收件人发送消息。

[c4b40d7](https://github.com/leeguooooo/keytomo-server/tree/c4b40d7dbb723cdb710c703788fadca535b9658f) 通过 310 项 Node 测试，无跳过。另通过交互式终端和 Chrome 三语布局、编辑器、锁定、离线草稿、安全设置、个人库、分享、团队和模拟扩展弹窗回归。登录建议测试只允许合成库的回环网络请求，未出现对外 HTTP 请求。用本机模拟剪贴板验证必须点击才能复制，且复制结果为固定官方文档地址。未登录第三方网站检查真实账号状态。以上功能均未包含在 0.4.1 草稿中。

### 环境变量的一次性操作 · 2026-12-31

[5f66633](https://github.com/leeguooooo/keytomo-server/tree/5f666334de97f04e8cd6953db320523017fb3959) 在本地 Worker 和 D1 模拟器验证了申请任务没有读取权限、并行接手只成功一次、启动只授权一次，以及读者组更新版本后原任务失效。该轮所有者页面的锁定测试未通过。修复了切换动态对话框时丢失共享状态元素的问题，补上锁定后元素仍然存在、没有残留内容的检查。

[e3933cf](https://github.com/leeguooooo/keytomo-server/tree/e3933cf320afd19af3719a44cec1afa51c489056) 在隔离 macOS 工作区通过 327 项 Node 测试。另用临时 HOME、真实伪终端和合成账号验证无个人库配置的成员申请、所有者拒绝与批准、只传选定字段和第二次执行被拒绝。Chrome 覆盖所有者管理和成员申请、撤权、延迟与丢失响应及锁定清空。回归另覆盖个人条目、登录、附件、备份恢复、原有授权助手与三语布局。仅使用测试程序验证数据流，未运行客户程序或修改真实环境。

### 启动许可与离职复核 · 2026-12-31

[a3dcaf6](https://github.com/leeguooooo/keytomo-server/tree/a3dcaf6903710bb2c4cd2d5399c9e0988a2356f4) 在隔离 macOS 工作区通过 330 项 Node 测试，零跳过。另用真实终端验证申请人空配置、所有者绑定程序、拒绝、批准、只传选定字段、取消和防止重复执行。Chrome 覆盖成员和所有者操作、登录、三语布局、撤权和锁定清空。另跑了原有代理、CLI 迁移、备份恢复、扩展弹窗及账户安全回归。

- 本地 Worker 和 D1 模拟器拒绝了未声明启动复查能力的旧接手请求。并发接手只有一次成功，重复启动授权被拒绝。读者组变更导致原任务失效。复核接口读回两次申请和一次启动许可。另通过账户恢复的并发、回滚和通知验证。
- 内存合成库验证了接手后撤销担保人、资源换版、响应丢失和程序管道中断。用 207 条任务验证汇总不受 200 条列表上限影响，另用 211 条结果未知的任务验证分页、目标追查和缺页报错。
- 测试仅在本机程序和合成服务上完成，未在生产 D1、用户业务系统或已发布的商店客户端上运行。任务状态不能替代外部系统的执行记录。这些改动没有进入 0.4.1 草稿。

### 泄露应急 · 2027-01-01

[29d99c0](https://github.com/leeguooooo/keytomo-server/tree/29d99c0ad9dd88ba3440083770ba5f2b141f479f) 在 GitHub Actions（[运行 52993421524](https://github.com/leeguooooo/keytomo-server/actions/runs/52993421524)）通过 438 项 Node 测试，无跳过。

- 本地 Worker 和 D1 模拟器上，两个并发的停用请求只有一个成功。定时授权变为已撤销，待处理任务变为已取消，同组另一项资源仍可读取。
- 内存合成库验证了已接手但未启动的任务无法再启动，漏报读者组、版本过期和中途一步被跳过时数据完全不变，以及资源删除后仍可查询交付情况。
- Chrome 从变量编辑页完成停用，并显示领取过的成员。

仅使用合成数据，未在生产 D1 或已发布的客户端上运行，也没有接入来源系统换值。
