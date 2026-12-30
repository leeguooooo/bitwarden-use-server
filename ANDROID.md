# Android 原生应用自动填充预览

仅在 Android 12 或更高版本、当前 Android System WebView 与经过授权签名的测试包中试用。未完成 Android 实机验证。用合成账号，不要导入真正的密码。

## 启用和使用

1. 用 `node scripts/native-package.mjs android` 生成测试包。输出是未签名 APK，授权人员须在独立签名环境中签名后安装。不要用裸 Tauri 默认工程替代。
2. 在系统设置中搜索「自动填充服务」，主动选择 KeyTomo，阅读并接受系统提示。关闭时回到同一设置，切回原服务或选「无」。
3. 打开可信原生应用的登录页，点击账号或密码输入框，选择 KeyTomo。确认页会显示安装包名称和当前签名证书的 SHA-256 指纹。第一次请通过发行方可信渠道独立核对两者。不要仅凭应用名称或图标判断。
4. 在 KeyTomo 建立单独的测试登录项，在网址字段中粘贴核对过的完整绑定地址。格式为 `keytomo-app://org.example.app/sha256/<64位小写十六进制证书摘要>`。不自动为网站已有账号创建关联。
5. 回到目标应用重新发起填充，输入自己的 HTTPS 密码库根地址、邮箱、主密码和已启用的第二因素。只有精确绑定的账号可以选择。再次核对包名和账号，确认后才交给系统填入。不会替你提交表单。

## 保护范围

- 系统服务受 [BIND_AUTOFILL_SERVICE](https://developer.android.com/reference/android/service/autofill/AutofillService) 保护，内部选择页不可由第三方直接启动。初始建议没有凭据。一次性请求在两分钟后失效，切后台取消。系统提供的原生字段和包签名会再次核对。
- 仅接受单窗口、两个可见且声明了自动填充提示的 Android EditText 登录表单。签名不可见、证书轮换、多签名、WebView、HTML、跨窗口、无明确字段提示、多步登录或注册页会被跳过。缺少应用包可见性时不会请求全设备应用清单。
- 不接受网站地址、域名推断、正则、部分路径或仅含包名的绑定。没有对网页实施 Digital Asset Links 互信校验，因此不向网页提供凭据。浏览器请使用单独的浏览器扩展。该服务不提供通行密钥或系统保存回调。
- 账号选择页加载 APK 内的静态资源，使用项目现有登录和解密模块，不保存密码到磁盘，不复用主窗口会话。只在主帧的固定应用来源接收用户选择。结果使用 [Android 一次性数据集](https://developer.android.com/reference/android/view/autofill/AutofillManager#EXTRA_AUTHENTICATION_RESULT_EPHEMERAL_DATASET)。填入后目标应用能够读取明文，因此绑定目标和输入服务器地址时须谨慎。

## 验证

`node --test test/android-provider.test.mjs` 验证绑定筛选、拒绝错误目标、生成工程权限与静态资源依赖。尚需用两套不同证书的测试包分别检查系统授权、可见性、同包名替换、双账号选择、取消、后台切换、超时、网络故障、无 WebView 兼容功能和一次性填入。此测试不等于 Kotlin 编译通过或平台安全审计。
