# 迁移中心

当前为私有预览，请只用合成数据。导出文件通常包含明文密码、验证码密钥和备注。请在可信设备上操作，避开共享目录和自动同步目录，勿将导出文件提交到 Git、发到聊天或交给第三方转换工具。

## 结构化 1Password 条目

开发分支将 15 个额外类别映射为安全笔记，覆盖软件许可、银行账户、数据库、驾照、户外许可、会员、护照、奖励计划、社会保障号、无线路由器、服务器、邮箱、API 凭据、病历和加密钱包。支持的字段保留名称、章节、顺序和值，默认隐藏。网址不会成为自动填充目标。类别编号参考 [1PUX 格式资料](https://pwbuddy.com/export-formats/1password)，结构说明见 [1Password 官方文档](https://support.1password.com/1pux-format/)。

导入器只处理明确支持的字段结构。遇到未识别的字段值类型、通行密钥、附件或独立文档会跳过整条并计入预览。空模板不会生成只有类别和标签的笔记。迁移后请逐项核对，未完成真实库验收。

## 支持的来源

| 来源 | 文件 | 注意事项 |
| --- | --- | --- |
| Apple 密码 | 密码导出的 UTF-8 CSV | 读取标题、网址、用户名、密码、备注及可识别的 OTPAuth。无法读取钥匙串数据库、证书或通行密钥。 |
| 1Password | [1PUX v3](https://support.1password.com/1pux-format/) | 直接选择未加密的 .1pux。支持可映射的登录、密码、安全笔记、信用卡、身份与 SSH 密钥。库名、类别、标签保存为加密自定义字段。 |
| 1Password | [CSV 导出](https://support.1password.com/export/) | 支持登录和密码字段。CSV 本身可能缺少部分信息，优先选 1PUX。 |
| Chrome、Edge、Firefox | 密码导出的 UTF-8 CSV | Chrome 和 Edge 表头相同，预览合并显示。Firefox 非标准来源匹配会保留网址并停用自动填充。 |
| Bitwarden | 个人库未加密 JSON | 可选择把文件夹路径映射为加密字段。加密导出、组织内容和集合不支持。 |

## 操作步骤

1. 打开新版网页密码库的「导入条目」，选择一个导出文件。无需指定来源。识别依赖文件内容与表头，改扩展名不会转换格式。请使用导出器原始文件，勿用表格软件打开再保存。
2. 核对来源、待新增、重复、跳过数量和具体原因。预览只在本机处理，取消后不会写入。附件、通行密钥、已归档或无法安全映射的内容可能导致整条记录跳过。预览无法报告源应用没有导出的内容。
3. 确认后，客户端逐条加密，再将密文保存到你的服务器。请在另一端同步并抽查账号、密码、备注、网址和动态验证码。保留原库与独立备份，核对后安全清理临时导出文件。

文件上限为 JSON、CSV 各 20 MB，1PUX 为 32 MiB。CSV 仅接受逗号分隔，最多 10,000 条记录、64 列、每条 64 KiB。1PUX 支持 Store 和 Deflate，最多 10,000 条目、4,096 个 ZIP 成员，解压总量最多 64 MiB，export.data 最多 16 MiB。文件结构异常、损坏或超出限制会停止解析。

## 命令行

先执行 `keytomo setup` 连接目标密码库。预览也要求登录，以便与现有条目比较。命令只输出来源和统计，不打印文件中的值。去掉 `--preview` 后仍须输入 `import` 确认。

```sh
keytomo import ./passwords.csv --preview
keytomo import ./vault.1pux --preview
keytomo import ./personal.json --map-folders --preview
keytomo import ./passwords.csv
```

## Bitwarden 字段

支持登录、加密笔记、银行卡、身份和 SSH 密钥。有效的备注、收藏、自定义字段、密码历史、登录网址及 TOTP 密钥会随条目保存。界面可能只显示部分字段。新记录使用新 ID、密钥和创建时间。源库的 ID、创建和修改时间等系统元数据不会复制。空文件夹不会建立。

有组织归属、集合、附件、通行密钥、重新验证要求、删除标记、未知或不合法字段的条目会整条跳过。导出文件本身可能缺少附件等内容，导入器只能检查 JSON 里实际存在的数据。

默认跳过带文件夹的条目。调用方可以显式开启路径映射，将文件夹名保存为加密的文本自定义字段 `Bitwarden folder`。此选项不会创建原生文件夹。无法解析文件夹 ID 或条目已有同名字段时会跳过该条目。

```js
const plan = preview(json, current, { folderMode: 'field' })
// 仅展示计数。plan.items 包含明文，禁止记录到日志。
const { duplicates, unsupported, reasons, mappedFolders } = plan
// 用户确认后执行
const added = await migrate(vault, plan)
```

## 去重和恢复

对可迁移字段做本地全量比较，忽略对象属性顺序、空集合和 null。列表顺序保留。名称相同但密码、备注或网址不同的记录会分别新增，已有条目不会被覆盖。已有条目后来被修改时，再次导入原文件会创建另一条记录。

每次写入前的整批检查会重新读取服务端数据。导入过程不保证跨设备事务或并发去重。请勿在多个窗口同时导入同一文件。单条加密后的请求不可超过 256 KiB。失败时会停止后续写入，保留此前已成功的条目。

## 合成数据测试

```sh
node --test --test-concurrency=1 test/migration.test.mjs test/import-flow.test.mjs test/import-csv.test.mjs test/onepux.test.mjs
```
