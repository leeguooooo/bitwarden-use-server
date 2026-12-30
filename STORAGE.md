# 个人文件夹与附件

个人库使用现有 D1 数据库。重新执行 worker/schema.sql 可给旧库增加文件夹、附件、下载票据及其触发器，无须修改旧条目或开通 R2。升级前先备份原库。

- 文件夹名称在客户端用用户密钥加密。安全删除文件夹时，条目改为未分类并更新版本号，原条目与附件仍保留。
- 附件名使用条目密钥加密。每个文件单独生成随机密钥，内容经认证加密后存储，文件密钥由条目密钥包装。服务端能看到条目归属、文件数量、密文长度和时间。离线快照仅含附件元数据。
- 单文件明文最多 1 MiB。D1 的[单行上限](https://developers.cloudflare.com/d1/platform/limits/)为 2,000,000 字节，当前实现同时为 Base64 和元数据留出空间。免费额度受账户其他工作负载影响，接近上限时需实际测量 Worker CPU 时间。
- 删除所属条目会级联删除文件和票据。请勿将真实文件用于预览测试。备份范围和恢复限制见 [BACKUP.md](BACKUP.md)。

## 命令行

`keytomo attachment` 使用条目和附件的完整 UUID，支持 list、upload、download 和 remove，参数见 [README](README.md)。本机上传只接受不超过 1 MiB 的普通文件，拒绝末级符号链接。下载只向调用者明确提供的新路径写入，权限为 0600。请避开共享目录和自动云同步目录。终端历史可能保留文件名和 ID。

官方 Bitwarden CLI 2026.11.2 可以读取附件名，但下载命令要求 Premium。本服务不提供该订阅资格。需要下载时请使用 KeyTomo 的网页或命令行。

## 接口

在已解锁的在线客户端调用 `vault.storage()`，手动锁定、自动暂停或切换会话后请重新获取。读写只允许当前实例的个人所有者。示例中的 file 为 File 对象。

```js
const storage = vault.storage()
const folder = await storage.createFolder('工作室')
const item = await vault.save({type: 2, name: '项目资料', secureNote: {type: 0}, folderId: folder.id})
const fileInfo = await storage.upload(item, file)
const fresh = (await vault.list()).find(row => row.id === item.id)
const bytes = await storage.download(fresh, fileInfo)
```

KeyTomo 文件操作在 /v1/items/:id/attachments 下。文件夹使用 /v1/folders。修改或删除后重新读取版本；旧版本写入会被拒绝。官方兼容接口提供 /api/folders 和 /api/ciphers/:id/attachment/v2 两阶段上传，直接模式接受 multipart 的 data 字段。尚未完成的上传不会出现在同步列表，15 分钟后不可继续，下次预留时回收元数据。GET /api/ciphers/:id/attachment/:fileId 返回与文件和有效会话绑定的下载链接，60 秒内有效，仅可读取一次。代理禁止记录含 ticket 的完整 URL。

本地合成测试覆盖加密文件夹、父条目隔离、一次性下载、两阶段上传、锁定和过期、密文损坏、级联删除、跨库恢复。实际官方应用与公网 D1 额度需要独立验收。

## 一次新增文档和附件

在开发分支客户端点「新建」，选择「安全笔记」，选中「文档」后点「添加模板字段」。从设备选择不超过 1 MiB 的文件。名称留空时会使用文件名。保存后，客户端重新下载并解密核对文件字节。不要在标题或其他字段中填写不愿向解锁者展示的个人信息。

需要支持[原子文档写入](docs/document-write.md)的新服务端。连接旧服务器时不要把失败提示理解为已保存，也不要连续重试。先同步核对，避免在响应丢失时重复创建。已有条目的附件仍可用「文件夹和附件」单独管理。
