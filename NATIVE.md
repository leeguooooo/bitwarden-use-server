# BWU Preview 原生客户端

macOS、iOS 和 Android 共用一个 Tauri 2 工程。窗口加载打包时的 `ui/`，用户填写的 HTTPS 域名只提供 API。三端使用独立的预览应用标识 `com.leeguooooo.bwupreview`。将来切换正式标识时需要重新配置连接。

## 构建

在仓库根目录执行。仅在有余量的构建机上安装工具链和编译。需要 Node.js 24+、Rust 1.92+ 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。下面的命令固定 Tauri CLI 和 Rust 直接依赖的版本。首次生成的 `src-tauri/Cargo.lock` 应经过评审并归档后再用于发布。未锁定传递依赖前，构建结果可能随时间变化。

```sh
node --test test/native.test.mjs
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

安装 Android Studio、Android SDK、NDK、JDK 17 和当前 Android System WebView。设置 `JAVA_HOME`、`ANDROID_HOME` 和 `NDK_HOME`，确保 Android SDK licenses 已完成确认。以下命令构建 arm64 调试 APK。

```sh
rustup target add aarch64-linux-android
npx --yes @tauri-apps/cli@2.13.1 android init --ci
npx --yes @tauri-apps/cli@2.13.1 icon ui/mark.svg
npx --yes @tauri-apps/cli@2.13.1 android build --debug --target aarch64 --apk
```

## 安全边界和验收

- 壳层禁用开发者工具和新窗口，不授权前端调用本机文件、命令行或其他原生插件。主窗口限制在打包的入口页。CSP 允许用户填写任意 HTTPS API，输入主密码前请核对服务器归属。详见 [Tauri CSP](https://v2.tauri.app/security/csp/)。
- 仅用测试数据。客户端会保存服务地址和邮箱。剪贴板由操作系统管理。当前没有系统钥匙串、指纹解锁、系统级自动填充提供程序、任务切换预览遮罩或离线缓存。
- 各端分别测试启动、证书校验、登录、新建和编辑、导入文件选择、切后台后的锁定、超时、清空详情和重新登录。用另一台设备同步同一条测试记录，验证真实读写。若 WebView 缺少 Web Crypto 或对话框支持，应在输入前显示更新提示。
- 本阶段已做配置和静态测试。三端编译、签名、系统剪贴板、真机后台切换和实际 API 连接仍需分别验收。
