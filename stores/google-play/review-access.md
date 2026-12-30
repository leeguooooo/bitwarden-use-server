# App access · Google Play review

**准备稿，不能原样提交。** 下方英文材料对应需登录的个人密码库。由账号持有人在 Play Console 受限字段填写独立测试服务根地址、测试邮箱和测试主密码。不要把凭据写回文件、代码、商店说明、截图或邮件。正式填写前用当前 Play 分发包逐步复测，按实际部署更新说明。

- [ ] 提供单独、可重置、无真实记录的 HTTPS 审核实例，仅放虚构账号。先初始化所有者，审核人无需注册 Cloudflare、部署服务器、使用 VPN 或提供个人资料。
- [ ] 测试账户使用可长期重复登录的凭据，不启用一次性登录挑战、强制改密或地域限制。正常用户的认证保护保持原状。若需专门测试 MFA、改密或删除，单独提供第二个可重置的隔离实例，避免破坏主审核账号。
- [ ] 从外部网络和全新安装复测登录，确认数据可用、不会受 IP 白名单或访问网关阻挡。审核期间保持可用，并维护后续审查可用性。
- [ ] 如果打包了 Autofill 或 Credential Manager，提供可实际使用的审核目标原生应用及对应凭据、已核验的包名与签名、支持 passkey 的测试域名和操作路径。仅提供说明、占位符或截屏不能代替可用的测试条件。按 Console 的字段上限拆分审核说明。
- [ ] 核对 [Google Play 登录资料要求](https://support.google.com/googleplay/android-developer/answer/15748846?hl=en)，用英语填写。审核账号不得使用开发者本人或家庭密码库。

## English instructions for the primary review account

Instruction name: KeyTomo review vault

Use the dedicated HTTPS server URL provided in the private review instructions. Enter it in Server. Enter the review email and master password in the sign-in fields. Tap Unlock. The vault is already initialized. Do not choose Create a new vault. No Cloudflare setup, payment, one-time code or personal account is required for this review vault.

Open a sample login to view the saved account. Tap New to create a test entry, save it, then sync. Open Settings to manage the vault. For password changes, two-step login or account deletion, use the separate disposable review vault described below.

## English instructions for destructive actions

Instruction name: KeyTomo disposable review vault

Use the second server URL and its separate credentials. Open Settings, then Account security. To test deletion, select Delete account, enter the current master password, type DELETE in uppercase and select Delete permanently. This removes the server account and its vault records. The regular review vault remains available. Web deletion instructions are at https://keytomo.leeguoo.com/en/privacy/#delete-account.

## English instructions for optional Android services

Instruction name: Android autofill and device passkeys

On Android 12 or later, enable KeyTomo as the system autofill service. Open the supported native test app specified in the private review instructions. Tap its sign-in field. Choose KeyTomo, verify the app package and signing certificate against the supplied test details, unlock the review vault and choose the pre-linked demo login. The app does not submit the form. A browser page is not a valid substitute.

On Android 14 or later, device passkeys require a compatible device, strong biometrics and an associated native test app. Enable KeyTomo as a credential provider. Follow the supplied test app’s registration and sign-in steps, confirm the app and domain, then use the Android biometric prompt. The key stays on that device. A synced password vault is not a backup of a device passkey.

Only include the sections that apply to the submitted build. Enter actual server URLs and complete access instructions in the private Play Console fields before submitting.
