# KeyTomo 原生客户端

macOS、iOS 和 Android 共用一个 Tauri 2 工程。窗口加载打包时的 `ui/`，用户填写的 HTTPS 域名只提供 API。三端使用独立的预览应用标识 `com.leeguooooo.bwupreview`。将来切换正式标识时需要重新配置连接。

## 未签名开发包

先提交所有要打包的文件。以下入口在临时目录展开当前提交，只取 package.json、ui 和 src-tauri，重新生成图标和移动工程，不使用已有开发者配置。每次仅构建一个目标，Cargo 和 Gradle 并发均为 1。产物在 `dist/native/<目标>/<提交>/`，包含包、SHA-256 摘要和 revision.txt。脚本核对锁文件，Android 检查 APK 可读性，Apple 检查 Info.plist 和 arm64 架构。

| 目标 | 命令 | 产物 |
| --- | --- | --- |
| macOS 13+ Apple Silicon | `node scripts/native-package.mjs macos` | 无发行签名的 .app 归档 |
| iOS 16+ Apple Silicon 模拟器 | `node scripts/native-package.mjs ios` | 模拟器 .app 归档，不可装到真机 |
| iPhone ARM64 | `KEYTOMO_IOS_AUTOFILL=1 KEYTOMO_IOS_PASSKEYS=1 node scripts/native-package.mjs ios-device` | 未签名 IPA，仅供后续开发签名 |
| Android 9+ arm64 | `node scripts/native-package.mjs android` | 未签名 release APK，安装前需授权签名 |

本地预检包括 `rustup target list --installed` 和下文各端依赖。CI 采用 Rust 1.101.0、Node.js 24.22.1 和 Tauri CLI 2.13.1。Android 使用 JDK 17、SDK 37、NDK 28.2.13676358，需先由有权人员处理 SDK 许可。无需在本项目设置签名环境变量。脚本只清理自己的临时目录。

GitHub Actions 中手动运行 `KeyTomo unsigned native preview`，默认分别打包 Android、macOS 和 iOS 模拟器版。单独选择 ios-device 可构建 iPhone 版。版本字段填入 check-only 时只校验构建，不上传。工作流只向同一提交的既有私有 Release 草稿上传未签名产物，不发布。请在产物目录用 `shasum -a 256 -c *.sha256` 核对传输完整性。正式分发还需经过签名、平台验证和独立安全评审。

## 开发工具链

在仓库根目录执行。仅在有余量的构建机上安装工具链和编译。需要 Node.js 24+、Rust 1.92+ 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。下面的命令固定 Tauri CLI 和 Rust 直接依赖的版本。已提交 `src-tauri/Cargo.lock`，升级时需复核依赖变化。

```sh
node --test --test-concurrency=1 test/native.test.mjs test/biometric.test.mjs
cargo metadata --no-deps --format-version 1 --manifest-path src-tauri/Cargo.toml
npx --yes @tauri-apps/cli@2.13.1 icon ui/mark.svg
```

图标和移动工程是本机生成文件。对首次构建的移动目标，先完成以下对应平台的初始化，再执行一次图标命令。已经生成过的工程不必重复初始化。

### macOS 13+

在 macOS 安装 Xcode 命令行工具。下面的命令只构建当前机器架构的调试二进制。

```sh
cargo test --manifest-path src-tauri/Cargo.toml --lib -j 2
npx --yes @tauri-apps/cli@2.13.1 build --debug --no-bundle
```

### iOS 16+

使用 macOS、完整 Xcode、目标模拟器 SDK 和 CocoaPods。以下示例使用 Apple Silicon。

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
npx --yes @tauri-apps/cli@2.13.1 ios init --ci
npx --yes @tauri-apps/cli@2.13.1 icon ui/mark.svg
npx --yes @tauri-apps/cli@2.13.1 ios build --debug --target aarch64-sim --no-sign
```

真机调试需要在授权 Mac 的 Xcode 中选择开发团队和设备。不要把签名材料提交到仓库。

### Android 9+

安装 Android Studio、Android SDK、NDK、JDK 17 和当前 Android System WebView。设置 `JAVA_HOME`、`ANDROID_HOME` 和 `NDK_HOME`，确保 Android SDK licenses 已完成确认。以下命令构建带隐私保护的未签名 arm64 APK，避免直接分发 Android Studio 默认调试包。

```sh
rustup target add aarch64-linux-android
node scripts/native-package.mjs android
```

## 后台隐私

- macOS 和 iOS 在失去活动状态时通过原生视图遮住 WKWebView。macOS 的短暂失焦不会直接调用锁定，避免中断 Touch ID 授权。iOS 真正进入后台时要求前端锁定，再次激活后重新检查，锁定失败保留遮罩并尝试一次重载。应用切换预览、外接显示与系统录屏仍需实际设备验证。
- Android 打包脚本在创建 WebView 前启用 [FLAG_SECURE](https://developer.android.com/security/fraud-prevention/activities)，同时关闭系统备份和明文 HTTP。修改的是临时生成工程。Tauri 模板不匹配时停止打包，不能依赖直接执行 Tauri 的默认生成工程包含这些保护。
- macOS 目前使用浏览器扩展。iOS 工程可以嵌入凭据提供扩展，签名和系统授权仍需真机验收。Android 原生密码填充已通过一台设备的合成表单测试，通行密钥另需硬件验证。

## macOS Touch ID 快速解锁

每次用主密码登录后，用户可主动开启本次会话的快速解锁。仅 macOS 打包入口页的主窗口获准调用 `biometric` 命令。它只接受注册、读取和删除本应用固定钥匙串项目三种操作。移动端和普通网页不注册此桥。

- 注册时生成随机 32 字节密钥，使用 macOS 数据保护钥匙串，仅本机解锁时可读，不同步。每次读取都新建 LAContext，并要求当前已录入的 Touch ID 集合。取消、没有指纹、签名权限不足时无法使用，主密码登录仍可用。
- 会话内的用户密钥通过 Web Crypto AES-GCM 加密，绑定服务器和邮箱，密文仅在进程中保留。暂停时清除明文用户密钥。访问令牌仍留在内存用于恢复和注销。切勿将暂停等同于撤销服务器会话。
- 显式锁定丢弃本地密文并尝试清除钥匙串项目和注销服务器会话。异常退出后钥匙串中可能有孤立随机密钥，但不含登录凭据、令牌或密码库密钥。重启应用、切换账户或会话过期后需要主密码。
- 发布前使用正确签名与钥匙串访问组的应用检查首次授权、取消、后台恢复、会话过期、主动锁定、重启和指纹变更。已通过模拟测试，尚未在签名应用中实际调用 Touch ID。参考 [Apple 数据保护钥匙串说明](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains) 和 [访问控制选项](https://developer.apple.com/documentation/security/secaccesscontrolcreateflags) 。

## 安全边界和验收

- 壳层禁用开发者工具和新窗口，不授权前端调用本机文件、命令行或其他原生插件。主窗口限制在打包的入口页。CSP 允许用户填写任意 HTTPS API，输入主密码前请核对服务器归属。详见 [Tauri CSP](https://v2.tauri.app/security/csp/)。
- 仅用测试数据。客户端会保存服务地址和邮箱。剪贴板由操作系统管理。移动端尚无生物识别解锁。[iOS](IOS.md) 及 [Android](ANDROID.md) 的自动填充实现需分别验证，macOS 暂用浏览器扩展。离线快照需在各平台独立验证。
- 各端分别测试启动、证书校验、登录、新建和编辑、导入文件选择、切后台后的锁定、超时、清空详情和重新登录。用另一台设备同步同一条测试记录，验证真实读写。若 WebView 缺少 Web Crypto 或对话框支持，应在输入前显示更新提示。
- 本轮构建和签名情况见[验证记录](docs/verification.md)。Android 预览密钥仅用于测试包，不能用作正式商店签名。
