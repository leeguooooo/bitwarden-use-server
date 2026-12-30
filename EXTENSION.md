# Chrome / Edge 扩展预览

仅使用合成账号测试。运行 `npm run extension` 后，在 Chrome 的 `chrome://extensions` 或 Edge 的 `edge://extensions` 开启开发者模式，选择「加载已解压的扩展程序」，打开 `dist/extension`。修改代码后请重新生成并刷新扩展。

1. 打开目标 HTTPS 登录页面，点击 Keytuft 图标，或使用快捷键 Alt + Shift + U。快捷键冲突时可在浏览器扩展快捷键中调整。
2. 首次填写自己的 Keytuft 服务地址并登录。默认仅记住地址和邮箱。开启离线查看后还会保存一份加密快照。跨域服务需要允许扩展发起的 CORS 请求。
3. 本站匹配项优先展示。可按账号搜索，在详情页核对完整来源与账号，再点击「填入此账号」。扩展不会自动提交表单。

## 匹配边界

- 即使保存时采用域名匹配，也要求 HTTPS 来源相同，包括主机和有效端口。路径前缀和完整网址规则额外生效。正则、禁止匹配、未知规则和需要重新验证的条目不能填充。
- 仅请求 activeTab 与 scripting。点击后检查当前标签、网址、顶层文档和账号是否仍相同。只向该文档的隔离环境传入所选账号。
- 仅处理可见且唯一的登录密码框。跳过 iframe、改密字段、跨来源提交、非 POST 表单及提交按钮覆写。允许没有 form 标签的单页登录组件。用户名输入触发页面变化时再次检查密码框。
- 填入后的内容可被目标网页脚本读取。请核对目标网站。测试版暂不支持多步登录、Shadow DOM 或浏览器系统级凭据接口。

## 验证

```sh
npm run extension
node --test test/extension.test.mjs
node test/extension-browser.mjs
```

最后一项需本机已有 playwright-core 和 Chromium，可通过 PLAYWRIGHT_MODULE 和 CHROME_BIN 指定路径。它使用独立的临时浏览器上下文、合成登录页面和模拟的扩展 API。Chrome、Edge 实际加载扩展后的权限与弹窗行为仍需单独验收。
