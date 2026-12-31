<p align="center"><img src="ui/mark.svg" width="96" alt=""></p>
<h1 align="center">一串 · KeyTomo</h1>
<p align="center"><strong>密码库放在你自己的 Cloudflare 账户里。</strong></p>
<p align="center">给一个人用的自托管密码管理器。不用养服务器，Bitwarden 客户端也能连。</p>

<p align="center">
  <a href="https://github.com/leeguooooo/keytomo/releases/latest"><img src="https://img.shields.io/github/v/release/leeguooooo/keytomo?include_prereleases&label=release&color=6C5CE7" alt="最新版本"></a>
  <a href="https://github.com/leeguooooo/keytomo-server/actions/workflows/verify.yml"><img src="https://github.com/leeguooooo/keytomo-server/actions/workflows/verify.yml/badge.svg?branch=rewrite" alt="测试"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Strict-6C5CE7" alt="许可：PolyForm Strict 1.0.0"></a>
</p>

<p align="center"><a href="README.md">English</a> · 简体中文 · <a href="README.ja.md">日本語</a></p>
<p align="center"><a href="https://keytomo.leeguoo.com/zh/">官网</a> · <a href="#快速开始">快速开始</a> · <a href="#为什么要换过来">为什么要换过来</a> · <a href="https://keytomo.leeguoo.com/zh/migrate/">迁移</a> · <a href="https://keytomo.leeguoo.com/zh/self-host/">自托管</a> · <a href="docs/guide.zh-CN.md">使用手册</a></p>

<p align="center">
  <img src="docs/vault.zh-CN.png" width="73%" alt="KeyTomo 网页版，账号均为虚构">
  <img src="docs/mobile.zh-CN.png" width="22%" alt="手机上的同一个密码库">
</p>

> [!WARNING]
> **开发预览版，请只用测试数据。** KeyTomo 还没有经过独立安全审计。可以和现在的密码管理器并行试用，先不要把真实密码搬过来。

## 功能

- **跑在你自己的 Cloudflare 账户里。** 一个 Worker 加一个 D1 数据库，不需要 VPS 和 Docker，也不用买域名。
- **离开设备前就已加密。** 服务器存的是密文，但仍能看到邮箱、条目数量和时间这类元数据。
- **兼容 Bitwarden 客户端。** 官方命令行和 Chrome 扩展已用个人登录项测过。
- **不只存登录。** 还能存笔记、银行卡、身份、SSH 密钥和动态验证码，支持文件夹与标签，附件每个最多 1 MiB。
- **终端里也好用。** 用 `keytomo` 就能搜索和读取条目、生成密码、备份恢复。
- **随时能走。** 加密备份可以恢复到任意一台 KeyTomo 服务器，Bitwarden 客户端也能读这个库。
- **三种语言。** 应用和命令行都有英文、简体中文和日文。

## 为什么要换过来

现在用的密码管理器顺手，就不必换。KeyTomo 适合想自己保管密码库、又不想维护服务器的人。

| 你在用 | 换到 KeyTomo 有什么不同 | 这些情况建议别换 |
| --- | --- | --- |
| **1Password** | KeyTomo 不收订阅费。密码库在你自己的 Cloudflare 账户里，不在厂商的云上。 | 要和家人或团队共享，要同步通行密钥，或者需要成熟产品和客服。 |
| **Bitwarden** | 自托管不用再维护一台机器。KeyTomo 自己的客户端直接支持动态验证码和附件，不需要 Premium。测过的 Bitwarden 客户端可以接着用。 | 要用组织功能，要求产品经过审计，或者官方免费版已经够用。 |
| **苹果「密码」（钥匙串）** | 离开苹果设备也能用，有 Android 应用、Linux 命令行和网页版。还能存银行卡、笔记、SSH 密钥和文件。 | 设备全是苹果的，而且主要存登录和通行密钥。 |
| **Vaultwarden** | 不用管容器、反向代理和 TLS 证书。 | 已经有一台用得顺手的服务器，或者有多个用户。 |

通行密钥无法随导入迁移，请留在原来的地方。

## 快速开始

### 在自己电脑上试

需要 Node.js 24.2 或更高版本，不用注册账号，也不用装 npm 依赖。

```sh
git clone --branch rewrite --single-branch https://github.com/leeguooooo/keytomo-server.git
cd keytomo-server
npm run dev
```

打开终端里显示的地址，填入初始化码。数据只在内存里，结束进程就会清空。

### 安装命令行，建自己的服务器

macOS 和 Linux 用 Homebrew：

```sh
brew install leeguooooo/tap/keytomo
keytomo --lang zh-CN setup
```

不用 Homebrew：

```sh
curl -fsSL https://github.com/leeguooooo/keytomo/releases/latest/download/install.sh | sh
"$HOME/.local/bin/keytomo" --lang zh-CN setup
```

选 **2** 部署到 Cloudflare。需要先有 [Cloudflare 账号](https://dash.cloudflare.com/sign-up)和 Wrangler 4.151.3 或更高版本。KeyTomo 不会改你的套餐，用量计入账户原有的额度。每一步见[自托管说明](https://keytomo.leeguoo.com/zh/self-host/)。

> [!IMPORTANT]
> 请加密备份 `~/.local/share/keytomo/.local/cloud`。部署密钥丢了，可能再也登录不了。

## 把密码搬过来

| 来源 | 导出格式 | 不会导入 |
| --- | --- | --- |
| 1Password | 1PUX（优先）或 CSV | 带通行密钥的条目，超过 1 MiB 的文件 |
| Bitwarden | 个人库，未加密 JSON | 带通行密钥或附件的条目，组织条目 |
| 苹果「密码」 | CSV | 通行密钥，证书 |
| Chrome、Edge、Firefox | CSV | 通行密钥 |

```sh
keytomo import ./export.1pux --preview   # 只统计新增、重复和跳过的条目，不写入
keytomo import ./export.1pux             # 确认后才写入
```

导出文件里是明文密码，核对完就删掉，原来的密码库先留着。详见[迁移说明](https://keytomo.leeguoo.com/zh/migrate/)。

## 支持的平台

| 平台 | 状态 |
| --- | --- |
| 网页版 | 预览，由你自己的服务器提供 |
| macOS 和 Linux 命令行 | 预览，[安装](https://keytomo.leeguoo.com/zh/install/) |
| Chrome、Edge、Brave | 预览，需在开发者模式下手动加载 |
| Firefox | 临时安装的开发包 |
| Android | 预览 APK，[下载](https://keytomo.leeguoo.com/zh/android/) |
| macOS 应用 | 预览，已签名公证，支持 Apple 芯片 |
| iPhone | 仅 TestFlight 内部测试 |
| Safari | 实验性，尚未实机验收 |

## 安全

- 密钥在你的设备上派生，使用 PBKDF2-SHA256，迭代 600,000 次，格式与 Bitwarden 兼容。
- 主密码忘了无法重置。只有另存的加密备份能帮你找回条目。
- 网页版运行的是服务器发来的代码。谁控制了你的 Cloudflare 账户，谁就能改这些代码。

发现漏洞请不要开公开 Issue，发邮件到 leeguooooo@gmail.com，不要附上真实密码或导出文件。

## 文档

- [安装](https://keytomo.leeguoo.com/zh/install/) · [自托管](https://keytomo.leeguoo.com/zh/self-host/) · [迁移](https://keytomo.leeguoo.com/zh/migrate/) · [Android](https://keytomo.leeguoo.com/zh/android/)
- [使用手册](docs/guide.zh-CN.md)，包含全部功能和仍在开发分支上的部分
- [安全边界](SECURITY.zh-CN.md) · [部署](CLOUD.zh-CN.md) · [备份恢复](BACKUP.zh-CN.md) · [浏览器扩展](EXTENSION.zh-CN.md) · [验证记录](docs/verification.md)

## 开发

```sh
npm test             # 单元测试
npm run extension    # 构建浏览器扩展
```

网页、扩展和原生应用共用 `ui/`。服务端在 `worker/`，命令行在 `cli/`，Tauri 应用在 `src-tauri/`。有问题或发现 bug，欢迎提 [Issue](https://github.com/leeguooooo/keytomo-server/issues)。

## 许可

源码公开，但 KeyTomo 不是开源软件。个人和其他非商业用途免费，条款见 [PolyForm Strict 1.0.0](LICENSE)。商用、改作和再分发需要另外授权。通过式神安装的人也可以在公司里用于工作，范围见[附加许可](LICENSE-SHIKIGAMI.md)。第三方部分见 [NOTICE](NOTICE)。

KeyTomo 是独立项目，与 Bitwarden、1Password、Apple 和 Cloudflare 没有隶属或背书关系。
