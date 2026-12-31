# 个人文件夹与附件

个人库使用现有 D1 数据库。重新执行 worker/schema.sql 可给旧库增加文件夹、附件、下载票据及其触发器，无须修改旧条目或开通 R2。升级前先备份原库。

- 文件夹名称在客户端用用户密钥加密。安全删除文件夹时，条目改为未分类并更新版本号，原条目与附件仍保留。
- 附件名使用条目密钥加密。每个文件单独生成随机密钥，内容经认证加密后存储，文件密钥由条目密钥包装。服务端能看到条目归属、文件数量、密文长度和时间。离线快照仅含附件元数据。
- 单文件明文最多 1 MiB。D1 的[单行上限](https://developers.cloudflare.com/d1/platform/limits/)为 2,000,000 字节，当前实现同时为 Base64 和元数据留出空间。免费额度受账户其他工作负载影响，接近上限时需实际测量 Worker CPU 时间。
- 删除所属条目会级联删除文件和票据。请勿将真实文件用于预览测试。备份范围和恢复限制见 [BACKUP.md](BACKUP.zh-CN.md)。

## 命令行

`keytomo attachment` 使用条目和附件的完整 UUID，支持 list、upload、download 和 remove，参数见[使用手册](docs/guide.zh-CN.md#在终端管理附件)。本机上传只接受不超过 1 MiB 的普通文件，拒绝末级符号链接。下载只向调用者明确提供的新路径写入，权限为 0600。请避开共享目录和自动云同步目录。终端历史可能保留文件名和 ID。

官方 Bitwarden CLI 2026.11.2 可以读取附件名，但下载命令要求 Premium。本服务不提供该订阅资格。需要下载时请使用 KeyTomo 的网页或命令行。

### 把文件单独存成文档

开发分支的 macOS 和 Linux 终端可直接保存单个文件。标题采用隐藏输入，留空沿用文件名。核对字节数再输入 `add`。可省略 `--folder FOLDER_ID`，文档会放在未分类中。

```sh
keytomo document add ./sample.bin --folder FOLDER_ID
keytomo attachment download ITEM_ID FILE_ID ./verified-copy.bin
```

命令采用网页的文档模板。普通文件最多 1 MiB，允许空文件。拒绝末级符号链接、隐藏文件名和需要改写的文件名。路径会进入终端历史，建议使用不敏感的文件名。确认后只提交之前读入的内容，不会重新读取被替换的路径。条目和附件一起写入，读回核对标题、文件夹、文件名与二进制内容后才输出条目 ID 和附件 ID。写入后若通信中断，不会自动重试，请先同步并核对文档是否已存在。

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

## 多附件写入

开发分支的备份恢复和条目复制共用以下个人会话接口。原有单文件上传、独立文档创建、官方兼容客户端路径不变。

| 操作 | 请求与结果 |
|---|---|
| GET /v1/attachment-sets | 登录后检查协议 attachment-set-v1 和文件 ID 列表字节上限 maxManifestBytes。缺少对应数据表时检查失败。 |
| PUT /v1/attachment-sets/{batch}/{position} | batch 为客户端随机 UUID。position 从 0 开始连续编号。每次提交单个加密文件的 fileName、key、data，返回服务端文件 ID。重复位置会被拒绝。 |
| POST /v1/attachment-sets/{batch} | 发送加密的 item 和按位置排列的文件 ID 数组 files。服务端核对当前会话、文件集合与顺序、时限和目标文件夹。在同一数据库事务内创建条目、写入附件、检查数量并移除暂存。 |
| DELETE /v1/attachment-sets/{batch} | 仅清理当前会话对应批次的暂存。不会删除已提交的条目或附件。 |

暂存文件不出现在条目列表或下载接口中。每份文件的密钥由新条目的密钥包装，后者经库密钥包装后在最后提交时发送。文件位置、数量、密文长度与时间对服务端可见。每个会话暂存文件加密后按二进制长度合计不超过 32 MiB。单次提交的文件 ID 数组序列化后最多 1,500,000 字节。

单份暂存自上传起 15 分钟后失效。过期密文在下次暂存时清理，刷新访问令牌或删除会话也会清理对应暂存。客户端遇到失败时尽力清理，未承诺到期立即物理删除。提交结果未知时请先同步核对，避免重复创建副本。
