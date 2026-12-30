# 离线只读预览

只在可信的私人设备启用。在线登录后主动启用，客户端会重新拉取完整列表并保存一份加密快照。以后每次成功在线读取完整列表时，客户端都会尝试刷新该快照。缓存日期来自本机时钟。

在已加载的 Web 页面、原生 WebView 或扩展弹窗中，使用同一服务地址、邮箱和主密码单独选择离线解锁。此操作不发出网络请求。在线认证失败不会切换模式。离线期间仅能查看上次快照，无法修改、删除或同步。锁定后可重新在线登录。

## 设备与数据边界

- 每个运行环境有自己的 localStorage。浏览器、扩展和原生应用之间不共享缓存。仅保存完整列表的加密快照，附件内容、访问令牌、刷新令牌、登录凭据和明文密钥均不写入缓存。应用原有的服务器地址和邮箱偏好独立于快照。
- 使用 Web Crypto 的 HKDF-SHA-256 从已有主密码派生材料生成专用、不可导出的 AES-GCM 密钥。服务来源和规范化邮箱的 SHA-256 摘要用于区分账号，并绑定到认证数据。每次写入使用新的随机 96 位 IV。缓存文件大小和账号标识摘要可见。
- 清除缓存会移除当前环境中的对应条目。其他设备、已解锁窗口或已复制的旧快照不会被远程撤销。主密码变更后，旧快照仍可能被旧主密码解锁。避免使用共享设备。设备丢失、服务器撤权和备份恢复都可能影响数据时效。
- 浏览器存储受配额和清理策略限制。更新写入失败时保留上一份快照。清除站点数据、卸载扩展或应用都可能导致快照丢失。请另行做好备份。
- Web 页面断网后能否重新打开取决于应用外壳缓存。此模块只管理条目快照，无法保证页面资源离线可达。

## 接口

```js
const vault = new Vault(server)
await vault.unlock(email, masterPassword)
await vault.enableOffline()
await vault.lock()

if (await vault.hasOffline(email)) {
  await vault.unlockOffline(email, masterPassword)
  const items = await vault.list()
  await vault.lock()
}
await vault.disableOffline(email)
```

`offline` 表示当前会话是否为离线只读，`cachedAt` 表示本次会话中成功读取或写入的快照时间，`cacheError` 给出最近一次在线刷新缓存失败的提示。正常在线读取不依赖缓存写入成功。启用和清除操作失败时抛错。

测试命令为 `node --test --test-concurrency=1 test/offline.test.mjs test/core.test.mjs`。测试使用内存存储和合成条目，不访问真实密码库。
