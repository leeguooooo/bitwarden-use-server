# 登录安全建议

开发分支中，在网页、桌面或扩展解锁个人库后，进入「管理 → 登录安全建议」。命令行可以用 `keytomo review --options` 或 `bwu review --options`。原有 `review` 仍只显示本机规则判定的风险。

KeyTomo 按条目里保存的 HTTPS 主机名在本机匹配下表。没有储存动态码种子时列出两步验证指南，没有通行密钥记录时列出通行密钥指南。已在其他应用、手机或硬件密钥上配置的方式不会出现在本机数据中。请先核对网站的安全设置和组织政策，确认需要操作再继续。没有匹配建议不能证明账号安全。

| 服务 | 精确匹配的主机 | 官方指南 |
|---|---|---|
| GitHub | github.com | [通行密钥](https://docs.github.com/en/authentication/authenticating-with-a-passkey/managing-your-passkeys)、[两步验证](https://docs.github.com/en/authentication/securing-your-account-with-two-factor-authentication-2fa/configuring-two-factor-authentication) |
| Google | accounts.google.com、myaccount.google.com | [通行密钥](https://support.google.com/accounts/answer/13548313)、[两步验证](https://support.google.com/accounts/answer/185839) |
| GitLab | gitlab.com | [通行密钥与两步验证](https://docs.gitlab.com/user/profile/account/two_factor_authentication/) |
| Dropbox | dropbox.com、www.dropbox.com | [通行密钥](https://help.dropbox.com/account-access/passkey-log-in)、[两步验证](https://help.dropbox.com/en-us/account-access/enable-2-factor-authentication) |
| Microsoft 个人账号 | login.live.com、account.microsoft.com | [通行密钥](https://support.microsoft.com/en-us/accounts-billing/security/create-save-passkey) |
| Cloudflare | dash.cloudflare.com | [两步验证](https://developers.cloudflare.com/fundamentals/user-profiles/2fa/) |

当前目录只列出已核对的指南，未收录的功能不代表网站不支持。不会按部分域名识别自建实例，不匹配 HTTP、带用户信息的网址、非标准端口、停用或正则规则。受限记录也不会参与匹配。

匹配过程中不会向这些网站查询账户状态。正常登录和同步仍需连接自己的密码库服务器。只有手动点击「复制官方指南网址」才将预先收录的帮助页面地址复制到剪贴板。命令行输出条目 ID、标题和官方指南，请在私密环境查看，避免把敏感信息写进标题。KeyTomo 不会替你打开页面、登录或更改第三方设置。
