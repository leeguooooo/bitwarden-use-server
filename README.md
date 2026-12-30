# bitwarden-use-server

[bitwarden-use](https://github.com/leeguooooo/bitwarden-use) 的个人密码库服务端，基于 [NodeWarden](https://github.com/shuaiplus/nodewarden) 独立维护。运行在用户自己的 Cloudflare 账户中。

**开发阶段。** 尚未完成安全评审、Cloudflare 免费账户实测和 bwu 端到端验证。请仅用测试数据。上游允许首个注册者成为管理员，在首次注册保护完成前请勿公开部署空库。

## 本地试用

使用 .node-version 指定的 Node.js 版本，在仓库根目录执行以下命令。已有 .dev.vars 时请保留原有密钥。

```sh
npm ci
test -e .dev.vars || (umask 077 && printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars)
npm run dev
```

默认使用 Workers、D1、SQLite Durable Objects 和 KV。附件使用 KV，受 Cloudflare 免费额度限制。R2 配置单独保存在 wrangler.r2.toml，需另行开通。不要在两个模式间直接切换，已有附件不会自动迁移。

## 上游维护

初始基线为 [b5931f9](https://github.com/shuaiplus/nodewarden/commit/b5931f9c61889127d3e0e24bcf9f1727500688db)，包含 v1.8.2 后的 10 个提交。保留原作者署名及 [LGPL-3.0](LICENSE)。2026-12-30 起，本仓库独立调整包名、默认存储、资源名称和 KV 匹配规则。Web 界面仍沿用 NodeWarden 品牌。

新克隆可执行以下命令检查上游变更。通过独立分支评审并测试后再合并，重点核对身份验证、数据迁移和部署配置。

```sh
git remote add upstream https://github.com/shuaiplus/nodewarden.git
git fetch upstream main
git log --oneline HEAD..upstream/main
```

[上游中文说明](UPSTREAM_ZH.md) 和 [英文说明](UPSTREAM.md) 仅供对照，部署默认值已变更。上游 GitHub 工作流和模板保存在 .upstream-github，默认不运行。
