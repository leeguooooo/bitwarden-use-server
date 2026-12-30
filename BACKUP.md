# KeyTomo 个人条目加密备份

请先用合成数据演练。恢复前保留原库和原备份文件，已有目标库也建议先单独备份。

## 使用范围

备份从解锁后的 `vault.list()` 读取个人条目，覆盖登录、笔记、银行卡、身份、SSH 密钥，以及这些条目中的自定义字段、密码历史、收藏和嵌套数据。备份不包含账户凭证、主密码、设备会话、源库密钥或服务端配置。恢复后会分配新的条目 ID、密钥和时间戳。

当前不支持附件、组织、原生文件夹、受限或已删除的条目。遇到这些数据或未知顶层字段时，整份备份会报错，避免生成缺少记录的文件。加密文件上限为 32 MiB。保存到目标库时仍受单条写入限制。

## 备份

1. 先同步并确认源库记录完整。
2. 设置至少 14 个字符的独立备份密码，请勿复用主密码。保管好密码和文件，分开存放。丢失密码后无法从服务器找回。
3. 将生成的加密文件保存到单独的位置。尝试解密并预览，检查条目总数和创建时间，再决定是否轮换旧备份。

版本 1 的外层 JSON 只包含格式名、版本、随机盐、随机 IV 和密文。客户端使用 Web Crypto 的 PBKDF2-HMAC-SHA-256（600000 次迭代，16 字节盐）派生 AES-256-GCM 密钥。每份备份使用新的随机盐和 12 字节 IV，认证标签为 128 位。头部字段参与认证。创建时间和条目内容一同加密，文件大小仍然可见。参考 [OWASP 密码存储指南](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) 和 [MDN AES-GCM 参数](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams)。

## 恢复

1. 登录已初始化的目标库，可以是空库，也可以已有条目。选择加密文件并输入独立备份密码。
2. 预览时验证格式和完整性。密码不正确或文件损坏时不会写入。核对总数、已有数量、将新增数量，再确认。
3. 确认后重新读取目标库，按内容和数量匹配，逐条以目标库密钥重新加密后新增，已有条目不会被修改或删除。若源库有两条完全相同的记录而目标库只有一条，将补入一条。同名但密码、备注或其他可编辑字段不同的记录分别保留。
4. 恢复后自动读回并比较内容。若中断或核验失败，先同步，再从头预览。此前成功的写入会保留。恢复期间避免多窗口写入或改动目标库，跨条目写入没有事务保证。

## 接口

```js
const text = await createBackup(await source.list(), backupPassword)
const plan = await previewBackup(text, backupPassword, await target.list())
// 展示 plan.createdAt、plan.total、plan.duplicates、plan.items.length。
// 用户确认后传入原始 plan。计划仅可执行一次，包含明文，禁止记录或持久化。
const saved = await restoreBackup(target, plan)
```

测试命令为 `node --test test/backup.test.mjs`。测试使用临时本地数据库和合成数据。
