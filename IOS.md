# iOS 密码自动填充扩展

这是可选的原生开发预览。使用 [AuthenticationServices 凭据提供扩展](https://developer.apple.com/documentation/authenticationservices/ascredentialproviderviewcontroller)，不使用系统剪贴板或跨应用共享偏好。默认构建不启用。不要用真实账号试验。

## 构建与检查

在已安装 [原生构建依赖](NATIVE.md) 和 XcodeGen 的 macOS 构建机上运行。脚本支持当前项目锁定的 Tauri CLI 2.13.1 模板。

```sh
node --test test/ios-provider.test.mjs
node test/ios-native.mjs
KEYTOMO_IOS_AUTOFILL=1 node scripts/native-package.mjs ios
```

### 模拟器安装验收

在有空闲容量的 macOS 测试机上运行，使用已解压的模拟器版 `KeyTomo.app`。请先核对发布包的 SHA-256。安装测试要求包含凭据提供扩展。命令默认依次创建临时 iPhone 和 iPad，逐个核对宿主、扩展标识、版本、平台和安装后二进制摘要。每台设备执行首次启动和重新启动，两次分别等待 10 秒并核对进程。测试结束只关闭和删除本次创建的设备。

```sh
python3 -B test/ios-installed.py ./KeyTomo.app --require-codes
```

新版请保留 `--require-codes`，以便确认验证码能力确实写入扩展。检查不支持验证码的历史包时可省略。前后两次检查还会比较版本号、支持的设备类型和扩展声明。可用 `--family phone` 或 `--family tablet` 单独检查一类设备。测试不读取已有模拟器中的密码库，不会启用系统自动填充，不验证真实网站、真机生物识别或 TestFlight 分发。

手动生成工程时，在 `tauri ios init` 和图标生成之后执行一次 `node scripts/ios-provider.mjs`，再构建。它修改新生成的 XcodeGen 工程，嵌入 KeyTomoAutoFill.appex，并为宿主和扩展添加 [AutoFill Credential Provider 权限](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.authentication-services.autofill-credential-provider)。已有定制工程不可直接套用，脚本遇到模板漂移会中止。生成目录仅供构建使用。

构建面向 iPhone 的未签名 IPA 时，使用安装了 Xcode、XcodeGen、CocoaPods 和 Rust iOS 目标的 Mac。以下命令包含自动填充与设备通行密钥扩展。

```sh
KEYTOMO_IOS_AUTOFILL=1 KEYTOMO_IOS_PASSKEYS=1 node scripts/native-package.mjs ios-device
cd "dist/native/ios-device/$(git rev-parse HEAD)"
shasum -a 256 -c *.sha256
```

在 GitHub Actions 选择 ios-device 且将版本字段填为 local-signing 时，工作流会把未签名包、提交号和摘要保存为保留一天的私有构建产物。请在授权的签名机上下载并核对，勿向 CI 上传证书或描述文件。

构建脚本会解开 IPA 内的 Payload，检查宿主和扩展的 DTPlatformName 是否都为 iphoneos，再检查 ARM64、扩展入口、能力声明和版本。未签名 IPA 不可直接安装。开发签名需要为 `com.leeguooooo.bwupreview` 与 `com.leeguooooo.bwupreview.autofill` 分别配置匹配的描述文件，应用及扩展必须属于同一团队，并覆盖测试设备。

未签名模拟器包可用于检查构建结构。真机验收需要分别为宿主与扩展配置有效的开发团队、显式 App ID 和匹配此权限的描述文件。签名后应检查两个可执行文件实际携带的权限。不要提交签名材料。

## 首次使用

1. 先创建 KeyTomo 测试库。添加含 HTTPS 网址、账号和密码的登录项。网址应使用目标站点实际主机名。
2. 在 iOS 设置的密码自动填充提供方列表中启用 KeyTomo。系统进入[配置界面](https://developer.apple.com/documentation/authenticationservices/ascredentialproviderviewcontroller/prepareinterfaceforextensionconfiguration())后，输入自己的 KeyTomo HTTPS 根地址，核对域名，点击信任。扩展不接受网页或其他应用提供的密码库地址。更换服务器时先关闭再重新启用提供方，核对配置界面。
3. 在受支持的 HTTPS 网站上，从密码选择器打开 KeyTomo。核对上方的目标站点和密码库服务器，再输入邮箱、主密码及可选的验证码。主密码留在扩展进程，登录验证值只发给已确认的密码库服务。
4. 从严格匹配的账号中选择一项，在系统扩展内再次确认网站和用户名。只有最后一步通过才会解密密码并通过 ASPasswordCredential 交还系统。取消、切后台和 90 秒超时都会取消请求。开发分支还在确认和交付时核对系统运行时间与设备时钟。即使计时器回调延迟，达到 90 秒或时钟回退到请求开始之前也会停止。服务端注销采用尽力而为策略，网络中断时会话可能存活到过期。

## 限制和待验项

- 仅接受单个 URL 类型的服务标识。系统仅提供裸域名、应用 ID、多个标识或空列表时不填充。部分 Safari 和第三方应用场景可能因此不可用。普通密码模式不提供自动 QuickType、通行密钥、自动保存和离线解锁。
- 目标和密码库地址仅接受标准 HTTPS 端口和 ASCII 域名。拒绝内网 IP、localhost、用户信息、国际化域名和重定向。仅对相同来源的记录提供填充。路径前缀规则收紧为完整 URL 匹配。正则、禁止匹配、重新验证、组织条目、缺少独立条目密钥或加密网址校验值的记录跳过。旧登录项请先在 KeyTomo 重新保存。
- 扩展只把用户确认的服务器地址存入独立的本机钥匙串项目，不共享应用登录，不保存邮箱、主密码、会话令牌和解密密钥。每次调用都需要联网重新解锁。HTTPS 响应限 2 MiB，最多读取 2,000 条记录。大型密码库会拒绝处理。
- 原生验证脚本用合成记录核对 JS 与 CommonCrypto 的登录验证值、解密、网址和校验规则。该测试不涉及真实钥匙串、系统选择器和实际网站。仍需在已签名设备上分别覆盖首次配置、取消、地址变更、错误服务器、两个同站账号、异站拒绝、验证码、切后台和最终系统交付。

## iOS 18 及以上的动态验证码（开发分支）

系统发起[独立的验证码请求](https://developer.apple.com/documentation/authenticationservices/ascredentialproviderviewcontroller/prepareonetimecodecredentiallist%28for%3A%29)时，扩展只接受一个明确的 HTTPS 网址。登录项须有匹配的网址、有效的加密网址校验值、账号和 TOTP 字段。它可以没有网站密码。仅提供域名、多个网址或原生应用标识时不会填入。

1. 使用合成账号在登录项中保存测试用 Base32 或 otpauth TOTP 配置。支持 SHA-1、SHA-256、SHA-512 和 6 至 8 位数字。带重复参数、未知算法或 HOTP 配置的条目不会生成验证码。
2. 在测试网站选择验证码填充。核对网站、服务器和用户名。登录密码库本身的两步验证码和准备交给网站的验证码是两次独立操作。
3. 只有确认「填入动态验证码？」后才生成一次验证码。剩余有效期不超过一秒时不交付，请等待下一轮重新选择。系统只收到当次数字，不会收到种子或网站密码。密码请求也不会回传验证码。
4. 验证取消、切到后台、换站和超时。开发验收使用 [RFC 6238 附录 B](https://www.rfc-editor.org/rfc/rfc6238.html#appendix-B) 的公开样例。尚未完成真机系统选择器验收，已发布的旧构建不随此提交改变。

## 可选的设备绑定通行密钥

单独开启此预览需要同时设置两个构建选项。现有密码填充功能保留。普通构建不声明通行密钥能力。

```sh
KEYTOMO_IOS_AUTOFILL=1 KEYTOMO_IOS_PASSKEYS=1 node scripts/native-package.mjs ios
```

要求使用 iOS 18 SDK 或更高版本构建；实际注册和登录需要 iOS 18+、已设置设备密码、有效签名、权限和 Secure Enclave。仅支持在此扩展内新建的 P-256 / ES256 通行密钥。模拟器不能证明硬件密钥或系统验证成功。不要把此预览作为唯一的登录方式。

- 用户在系统的通行密钥创建界面选择 KeyTomo，核对网站和账号，点击验证，再通过系统设备持有人验证。登录时每次单独授权。无交互请求一律要求系统显示验证界面。
- 网站标识、客户端数据摘要、允许和排除的凭据只接受 [AuthenticationServices 的系统请求](https://developer.apple.com/documentation/authenticationservices/ascredentialproviderviewcontroller)。只支持严格的小写 ASCII 域名，按 RP ID 精确匹配，不从密码条目、链接或应用自定义消息推导。iOS 17 不支持完整排除列表，拒绝通行密钥请求。
- 私钥由 [Secure Enclave](https://developer.apple.com/documentation/security/protecting-keys-with-the-secure-enclave) 创建和使用。仅公钥用于注册。私钥不可导出，不通过 KeyTomo 服务同步，不进入备份。设备丢失、重置或移除设备密码后可能无法继续使用。每个持有解锁设备所需凭据的人都有可能通过系统验证。
- 扩展将网站和账号等索引信息保存到本机钥匙串，并尝试向系统凭据目录登记，以便系统显示候选项。不会将通行密钥写入远程密码库。目前没有设备端的通行密钥管理和迁移界面。需要撤销时先在网站的安全设置中删除对应登录凭据；网站拒绝注册后，本机可能保留无效候选项。
- 使用 [WebAuthn](https://www.w3.org/TR/webauthn-3/) 的 none 证明、零签名计数器及设备绑定标志。不支持同步备份、自动升级、第三方导入、企业证明和大对象扩展。启用能力的键名见 [ProvidesPasskeys](https://developer.apple.com/documentation/bundleresources/information-property-list/nsextension/nsextensionattributes/ascredentialproviderextensioncapabilities/providespasskeys)。
- `node test/ios-native.mjs` 包含合成字节布局、RP 范围和允许列表检查。测试不调用真实的注册或签名流程。还需通过已签名设备验收系统选取、取消、凭据排除、同站多账号和网站端实际验证。

## TestFlight 分发前核对

依据 [Apple 的 SDK 最低要求](https://developer.apple.com/news/upcoming-requirements/)，当前上传构建使用 Xcode 26 及以上和 iOS 26 及以上 SDK。最低部署系统版本和编译 SDK 是两个不同设置。构建脚本及导出验收会逐项比对主程序与扩展的 Info.plist 和 Mach-O 中记录的 SDK。可在签名前运行 `python3 -B scripts/ios-sdk.py Payload/KeyTomo.app`。不符合时换用匹配的工具链重新构建，不修改归档里的 SDK 标记。

在签名机上确认 App Store Connect 中的应用、版本、构建号和目标测试组。先完成 App Store 分发导出，再把导出的真机 IPA 解压到全新目录检查。不要对未签名的模拟器包执行分发步骤。

```sh
python3 -B test/ios-distribution-test.py
ditto -x -k "$IPA" "$CHECK_DIR"
python3 -B test/ios-distribution.py "$CHECK_DIR/Payload/KeyTomo.app" \
  --team "$APPLE_TEAM_ID" --version "$MARKETING_VERSION" --build "$BUILD_NUMBER"
```

检查程序同时核对主应用和凭据扩展的版本、ARM64 真机平台、签名完整性、应用标识、团队、描述文件有效时间和签名证书。两者都必须允许 AutoFill 和 Beta 分发，禁用调试权限。意外新增的签名权限需要先核对用途。新送审版本必须显式声明密码、通行密钥和动态验证码三种能力，并保留服务器配置界面。历史构建 1.0（5）未声明验证码能力，不符合该新版要求。检查程序仅在临时目录读取公钥证书，不导出私钥。

上传前再通过 Apple 的构建校验。上传完成后检查处理状态、出口合规答复、测试组分配及内部测试状态。分组可用与已在用户手机安装是不同的验收项。应用商店审核单独进行。参考 [Apple 的 TestFlight 内部测试说明](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/)和[构建合规信息说明](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-export-compliance-information-for-beta-builds/)。
