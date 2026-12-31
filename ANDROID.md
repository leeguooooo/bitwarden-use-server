# Android 原生应用自动填充预览

仅在 Android 12 或更高版本、当前 Android System WebView 与经过授权签名的测试包中试用。已在一台 Android 16 真机上验证合成表单的密码填充。生物识别和通行密钥尚未完成真机验收。用合成账号，不要导入真正的密码。

## 下一版构建检查

官网上的 0.4.1 预览 APK 和 0.5.0 私有草稿 APK 均显示 1.0.0，内部版本码都是 1000000。1.0.1（1000001）是旧候选包，解锁时可能在选择账号后退出。1.0.2（1000002）修复了选择器自身的填充请求替换原授权的问题。Apple 版本号单独管理。这里的 Android 版本与 GitHub 预览标签分别管理。

构建前在 `src-tauri/tauri.android.conf.json` 设置 `version` 和 `bundle.android.versionCode`。项目采用主版本乘 1000000、次版本乘 1000、再加修订号的规则，每次首发或升级都应高于已用版本码。准备下一轮构建时，把已分发或已在商店占用的最大版本码写入 `scripts/android-version.py` 的 `PREVIOUS_CODE`。参考 [Android 版本管理](https://developer.android.com/studio/publish/versioning) 和 [Tauri 配置](https://v2.tauri.app/reference/config/)。

用 JDK 17 和 Android SDK 构建。APK 需要 apkanalyzer。构建 AAB 时，将 `KEYTOMO_BUNDLETOOL_JAR` 设为官方 [bundletool 1.18.3](https://github.com/google/bundletool/releases/tag/1.18.3) 的 bundletool-all-1.18.3.jar 路径，脚本会核对 SHA-256。构建脚本会检查配置，再从实际 APK 或 AAB 读取包名、版本号和版本码。自动填充选择器的独立目录还要核对 11 个文件，逐字节比对选择器、权限检查、验证码和依赖模块。缺少、重复、意外新增或内容不匹配时停止。签名后对实际交付件再执行一次以下命令。

```sh
python3 -B test/android/version_test.py
python3 -B scripts/android-version.py /path/to/signed.apk
python3 -B scripts/android-version.py /path/to/signed.aab
```

默认用当前目录的源码核对安装包。验证另一个提交时，在命令末尾加 `--source-root /path/to/candidate` 指向对应的干净检出目录。同一个版本号可能对应多次预览构建，不能仅凭版本号判定内容相同。

正式替换下载文件前，在独立测试设备上使用同一签名从旧版原地升级，核对合成账号、快照和草稿。不要先卸载。下面 1.0.0 的示例仍用于检查旧预览包。

### 历史数据兼容性

在包含历史提交的仓库运行 `node --test --test-concurrency=1 test/android/offline-upgrade.mjs`。用例直接读取官网 0.4.1 和草稿 0.5.0 对应提交中的存储与加密代码，创建临时合成库，再用当前客户端读取。0.4.1 没有离线编辑；0.5.0 另有草稿冲突与手动保留测试。两条路径都要在首次在线同步后才能新建离线草稿。测试使用内存存储，不会读取浏览器配置。它不覆盖 Android 安装器、系统 WebView 的存储迁移和设备密钥。

### 在临时模拟器测试原地升级

在 Installed KeyTomo preview checks 中单独选择 `upgrade`，指定包含新版已签名 APK 的草稿。该项不随 `all` 运行，以便旧候选包仍可测试首次安装。升级检查会拒绝内部版本码仍为 1000000 的草稿。

工作流核对原始下载件的 SHA-256、两份 APK 的签名证书、候选提交的版本配置和新包权限。在空白 Android 35 模拟器安装 0.4.1 下载件，将界面设为日语，冷启动确认设置保存。用 `adb install -r` 更新，再核对目标版本码、应用 UID、首次安装时间和日语登录界面。不会在已有安装上运行，也不会卸载或清除数据。

此项只检查安装和 WebView 偏好是否延续。还需在同一测试设备以合成库验证实际解锁与内容。0.4.1 只能创建快照；从支持草稿的 0.5.0 升级还需验证未提交的草稿。

### 在临时模拟器复测自动填充

在同一工作流中选择 `provider` 可以离线复现选择账号和原生确认流程。测试包按发行方式压缩代码，只替换密码库数据源，使用固定的虚构账号。它不能证明签名发行包可用。选择 `fill` 才会安装候选 APK 并连接隔离的合成库，要求仓库所有者启动，使用与临时服务器地址绑定的限时测试配置。两次测试分别验证密码和验证码，目标应用独立计算当前时间窗的验证码。

选择器输入邮箱时，系统可能再次请求填充。服务只对来自自己选择器的请求返回空结果并保留原授权。其他应用发起的新请求仍会替换旧授权。若切到后台或取消，请回目标输入框重新开始。确认框应显示目标应用包名、账号以及本次要填入的内容类型。

## 安装前检查

在隔离的构建机上用 Android SDK 命令行工具核对签名和最终 APK。开发分支验收脚本要求 `ANDROID_HOME` 包含 `cmdline-tools/latest/bin/apkanalyzer`，并使用 JDK 17。先核对独立保存的可信签名证书指纹，不要只检查文件名。

```sh
"$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --verbose --print-certs KeyTomo-1.0.0-android-arm64-preview.apk
python3 -B test/android/verify_apk_test.py
python3 -B test/android/verify_apk.py KeyTomo-1.0.0-android-arm64-preview.apk
```

密码选择页需要 noHistory。通行密钥页通过 onStop 取消请求并结束页面，重建时拒绝继续，相关代码检查位于 `test/android-provider.test.mjs`。

脚本读取安装包合并后的清单，核对应用标识、权限、服务和选择页的可见性、备份及明文流量设置，检查 ARM64 原生库。自动填充与凭据服务必须各自绑定对应的系统权限，参考 [Android 自动填充服务](https://developer.android.com/identity/autofill/autofill-services)和[凭据提供方](https://developer.android.com/identity/sign-in/credential-provider)。静态检查不验证设备能否唤起服务、关联目标、完成生物识别或填写密码。这些需要另外进行设备验收。

## 启用和使用

1. 用 `node scripts/native-package.mjs android` 生成测试包。输出是未签名 APK，授权人员须在独立签名环境中签名后安装。不要用裸 Tauri 默认工程替代。
2. 在系统设置中搜索「自动填充服务」，主动选择 KeyTomo，阅读并接受系统提示。关闭时回到同一设置，切回原服务或选「无」。
3. 打开可信原生应用的登录页，点击账号或密码输入框，选择 KeyTomo。确认页会显示安装包名称和当前签名证书的 SHA-256 指纹。第一次请通过发行方可信渠道独立核对两者。不要仅凭应用名称或图标判断。
4. 在 KeyTomo 建立单独的测试登录项，在网址字段中粘贴核对过的完整绑定地址。格式为 `keytomo-app://org.example.app/sha256/<64位小写十六进制证书摘要>`。不自动为网站已有账号创建关联。
5. 回到目标应用重新发起填充，输入自己的 HTTPS 密码库根地址、邮箱、主密码和已启用的第二因素。只有精确绑定的账号可以选择。再次核对包名和账号，确认后才交给系统填入。不会替你提交表单。

## 单独填入动态验证码（开发分支）

在登录项中同时保存验证器配置和目标应用的完整签名绑定。目标应用需要一个独立且已聚焦的原生单行输入框，明确使用 [AndroidX 的 2faAppOTPCode 提示](https://developer.android.com/reference/androidx/autofill/HintConstants#AUTOFILL_HINT_2FA_APP_OTP)。不会根据提示文字或应用名猜测，也不处理短信码、拆分数字框、网页或账号密码与验证码混在同一窗口的表单。

从系统选择 KeyTomo，核对应用和签名后解锁，选择账号。在原生确认框核对包名和用户名，点确认后才请求本次动态验证码。系统只收到验证码字段。验证器种子不发给目标应用。距失效不足或等于一秒、切到后台、请求过期或目标签名改变时停止。请重新从输入框发起请求。

验收脚本为新版 APK 准备了独立验证码表单。它在临时模拟器中用公开样例验证收到的数字，不打印码值。当前只验证了选择器脚本、绑定筛选和打包依赖；原生编译、系统弹窗和实际填写已在 API 35 模拟器用 1.0.2 签名包通过，真机仍待验收。官网旧版 APK 没有此功能。

## 应用可见性

从 Android 0.2.1 起，KeyTomo 声明可查询带 MAIN / LAUNCHER 入口的应用，以便系统发起自动填充时核对目标包名和签名证书。不会请求 QUERY_ALL_PACKAGES，不枚举应用列表，也不会把安装列表发给服务器。无法获取签名时，KeyTomo 不提供账号。

## 保护范围

- 系统服务受 [BIND_AUTOFILL_SERVICE](https://developer.android.com/reference/android/service/autofill/AutofillService) 保护，内部选择页不可由第三方直接启动。初始建议没有凭据。一次性请求在两分钟后失效，切后台取消。系统提供的原生字段和包签名会再次核对。迟到的旧弹窗只能领取原请求，不能清除新请求。系统取消、界面退出、超时或新请求取代旧请求时，已有选择失效。交付密码和动态验证码共用一次性检查。
- 密码填充仅接受单窗口、两个可见且用途明确的 Android EditText 登录表单。签名不可见、证书轮换、多签名、WebView、HTML、跨窗口、无明确用途、注册页和没有独立验证码标记的多步页面会被跳过。缺少应用包可见性时不会请求全设备应用清单。
- 不接受网站地址、域名推断、正则、部分路径或仅含包名的绑定。没有对网页实施 Digital Asset Links 互信校验，因此不向网页提供凭据。浏览器请使用单独的浏览器扩展。该密码填充服务不处理通行密钥或系统保存回调。Android 14 以上可另选下文的系统凭据提供方。
- 账号选择页加载 APK 内的静态资源，使用项目现有登录和解密模块，不保存密码到磁盘，不复用主窗口会话。只在主帧的固定应用来源接收用户选择。结果使用 [Android 一次性数据集](https://developer.android.com/reference/android/view/autofill/AutofillManager#EXTRA_AUTHENTICATION_RESULT_EPHEMERAL_DATASET)。填入后目标应用能够读取明文，因此绑定目标和输入服务器地址时须谨慎。

## 验证

装有 JDK 17 时，运行 `bash test/android/request-window.sh` 单独检查生产请求管理类，覆盖取消、超时、替换和并发领取。此用例不启动 Android 系统或读取设备数据。原生安装与系统输入框仍需单独验证。

`node --test test/android-provider.test.mjs` 验证绑定筛选、拒绝错误目标、生成工程权限与静态资源依赖。尚需用两套不同证书的测试包分别检查系统授权、可见性、同包名替换、双账号选择、取消、后台切换、超时、网络故障、无 WebView 兼容功能和一次性填入。此测试不等于 Kotlin 编译通过或平台安全审计。

0.2.1 的[已发布 APK 验收](https://github.com/leeguooooo/keytomo-server/actions/runs/52721044953/job/163170963139)在 Android 15 模拟器上覆盖了取消、证书不匹配条目过滤和确认后两个字段的内容校验。首次运行未显示填充入口，重跑通过。详见[验证记录](docs/verification.md)。

Android 16 实机测试使用 0.2.1 的签名 APK 和 0.2.3 的服务端。首次请求曾超时。遇到类似情况可以先打开一次 KeyTomo，返回测试应用后重新发起请求。核对目标包名和签名后再继续。不要把一次成功当成所有设备都能稳定唤起的保证。

## Android 14+ 本机通行密钥预览

此功能走 [Android Credential Manager 提供方接口](https://developer.android.com/identity/sign-in/credential-provider)，与 Android 12 的登录项填充分开。Android 13 及以下不会启用通行密钥服务。无需修改服务器或提交应用白名单。先用可删除的测试账号验证，并保留其他登录方式。

1. 在系统的密码和通行密钥设置中主动启用 KeyTomo。测试设备需要录入强生物识别，并支持硬件强制的每次使用验证。
2. 在支持 Credential Manager 的原生应用中发起创建，选择 KeyTomo。核对目标域名、应用包名和账户，同意查询后再通过系统生物识别。应用仅在用户选择提供方后处理完整请求。
3. 登录时再次选择 KeyTomo，确认域名和应用，选择本机账户并通过系统验证。查询阶段只显示通用入口，不提前泄露账号列表。没有匹配项时无法登录。
4. 关闭系统中的 KeyTomo 提供方即可停用。停用、退出 KeyTomo 密码库或清除登录状态不会删除设备密钥。需要移除时，先在网站或应用账户中移除对应通行密钥。当前没有逐条删除本地密钥的界面。卸载或清除应用数据可能使全部本机通行密钥永久不可用。

### 范围与限制

- 仅接受无委托来源、无外部 clientDataHash 的原生调用。拒绝浏览器、WebView 代签、多签名和无有效关联文件的请求。应用需在确切 RP 域名发布 [Digital Asset Links](https://developer.android.com/identity/credential-manager/prerequisites)。每次操作都直接查询 HTTPS 的 /.well-known/assetlinks.json，要求同一条记录包含正确包名、当前证书 SHA-256 和 delegate_permission/common.get_login_creds。查询会向目标域名暴露设备的网络地址。拒绝重定向、非公开或仅 IPv6 地址、不合规 JSON、超时和大于 256 KiB 的结果。只支持受限的 ASCII 域名和内联声明。
- 只支持 ES256、平台验证器、none 证明，不支持跨设备通行密钥、浏览器委托、PRF、硬件远程证明或同步。每个凭据用 [Android Keystore](https://developer.android.com/privacy-and-security/keystore) 独立生成 P-256 密钥，要求硬件支持。注册前要求强生物识别。登录时系统 [BiometricPrompt.CryptoObject](https://developer.android.com/reference/android/hardware/biometrics/BiometricPrompt.CryptoObject) 授权本次签名，不缓存授权，不导出私钥。
- 凭据按 Android 用户、原生包名、证书及 RP 隔离，账户元数据在应用私有存储中加密。它们属于当前 Android 用户，独立于 KeyTomo 服务器账号，不进入保险库或备份。共享 Android 用户时，其他已录入的强生物识别也可能获准使用该用户的密钥。设备丢失、重新录入指纹或签名变更后可能需要使用备用方式登录。
- 当前禁止重复注册同一用户句柄，避免覆盖现有密钥。如果服务端登记中断，可能遗留本地记录，请保留其他登录方式。本预览不适合唯一登录方式或真实敏感账号。

### 额外验收

`node --test test/android-provider.test.mjs` 检查生成工程、版本开关和权限约束。生成的 Android 工程另有 `AssociationTest.kt`，在构建机使用 Gradle 对相应变体运行单元测试。应覆盖同一记录校验、证书替换、跨包名、错误关系和跨声明拼接。还需在授权 Android 14+ 设备上通过自己的测试 RP 验证创建、用户取消、无硬件支持、后台中断、允许及排除列表、清除状态和服务端公钥验签。未做设备验收前不得将静态检查表述为成功签名。

在 0.2.1 中，用户名和邮箱提示可以同时出现。Android 15 给密码框追加的 passwordAuto 只在同时存在明确 password 提示时接受。没有明确用途提示时不填充。不会用提示文案或字段内容猜测用途。彼此冲突、注册、改密及验证码提示均拒绝填充。

### 隔离填充验收

`fill` 任务只允许仓库所有者从开发分支手动首次触发。需要专用临时 workers.dev 主机和空的合成账户。测试密码由安全随机数生成器独立生成，仅供这次测试使用。运行编号和仓库提交都是公开信息，不能用来生成测试密码。验收不接受真实用户、商店审核账号或常驻服务器。

由验收环境为 `KEYTOMO_ANDROID_FIXTURE` 临时提供主机名中 bwu- 后的 16 位标识、过期时间（毫秒）和 36 位随机十六进制密码，以英文冒号分隔。有效期最长一小时。邮箱使用 ci- 加相同标识和 @example.org。不要把密码放进工作流输入、网址、代码或日志。过期或重跑时换用新的空库。任务结束后删除测试用秘密、Worker、数据库和通知实例，并核对资源清单。过期时间约束验收脚本，不能代替销毁测试账户。
