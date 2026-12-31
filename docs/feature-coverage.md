# KeyTomo 功能与发布验收矩阵

**历史矩阵基线 2026-12-31 · `rewrite` · [705c30f](https://github.com/leeguooooo/bitwarden-use-server/tree/705c30f6ce04419841800b0ee732f5f3a08d812b)**

当前可验证的核心是单人自托管库。[数据表](../worker/schema.sql)限制每个部署只有一位所有者。家庭、企业和机器身份都需要新增隔离、授权和密钥分发能力。现有桌面包、浏览器扩展、移动端和命令行的验证程度各不相同。暂时只用合成数据。

这份清单按 1Password 公开的[个人与家庭方案](https://1password.com/pricing/personal)、[团队方案](https://1password.com/pricing/business)、[开发工具](https://www.1password.dev/)和[企业产品](https://1password.com/platform)整理。各行末列是 KeyTomo 的验收要求。预览功能、第三方服务和企业独立产品分开记录。未逐一核对所有地区、合作伙伴或历史版本，不能据此宣称全量等价。

- **已实现** 表示基线中存在可用路径，范围见同一行。**待验** 表示代码存在，目标设备或场景证据不足。
- **部分** 表示列出的子集有实现，其余仍缺。**缺失** 表示未找到端到端路径。设计稿、独立实验、策略函数或未合入的工作不改变状态。
- 单项通过要附提交、产物版本、测试环境、用例和结果。功能完成、独立安全审计、商店审核和安装验证分别记录。旧版实测只证明旧版，见[验证记录](verification.md)。

## 草稿打包之后的变更

下列结果以 0.4.0 草稿为起点。详见 [0.4.1 草稿验证记录](verification.md)。Safari、分区、条目关联和离线草稿属于其后的开发分支。已上架或送审的旧版应用需单独验证。

| 编号 | 新增范围 | 尚未覆盖 |
|---|---|---|
| D03、D07 | [一次性任务](team-tasks.md)绑定资源版本和成员，所有者在本机批准后将选定字段交给固定程序。申请人只看到状态 | 环境挂载、真实系统联调及独立安全审计 |
| D03、D07 | [定时授权](team-machines.md)限定字段、资源版本、期限和次数。可信 macOS 或 Linux 主机执行固定程序，支持撤销、换发和离职核对 | Windows、远端工作负载身份、发行包实测及独立安全审计 |
| D01 | [个人库字段引用与本地模板](cli-references.md)，默认只校验，输出需逐次批准 | Windows 模板读取、团队引用、Shell 插件、发行包实测 |
| P13 | [本机原库恢复演练](account-recovery-design.md)，支持独立验证器、一次性文件、换发撤销、空配置设备、应用内提醒和本机独立收件箱 | 公网与商店客户端、异地通知、独立审计和真实设备 |
| P04 | 网页与 CLI 支持网站主机名、附件名称、动态码有无、修改日期、排除与排序。网页有三语筛选面板和匹配数预览 | 原生移动端与发行包验证 |
| P04 | 当前结果可多选并预览标签的添加、分层改名和移除。逐项校验版本，失败时停止并重新读取 | 跨条目原子提交、原生移动端 |
| P06 | 网页、扩展和 CLI 共用离线英文口令生成器，支持 6–10 词。编辑器可选本机加密生成记录，在线解锁后可找回 24 小时内最近 10 条 | 发行包实测、原生移动端 |
| P08、P16 | 1PUX 额外结构化类别转为安全笔记，支持 独立文档与分区附件随原条目提交，每个文件最多 1 MiB，读回后核对名称、数量和内容 | 超限文档、通行密钥迁移和真实导出样本验收 |
| P02、P03 | 创建独立加密副本并核对附件，按字素放大显示。开发分支支持分区、库内关联、反向查看、备份保留引用和缺失提示 | 实体设备辅助功能和发行包验证 |
| P05 | 原生界面和扩展可选保存多个 HTTPS 地址和邮箱，切换时锁定原会话 | 同时解锁多个库、跨库检索、成员隔离 |
| P09 | [按条目启用历史](versions.md)，可查看更改类型、恢复内容、关闭并清空 | 回退附件版本、恢复原文件夹、常规备份导出历史 |
| P10 | [按字段分享](shares.md)，支持次数、有效期、撤销与用尽销毁 | 指定收件人验证、附件分享、身份审计 |
| P11 | 同文件夹无附件的重复条目提醒，密码等同用户名或单字符重复时提示。[本机匹配登录安全指南](sign-in-options.md)，覆盖六家服务 | 泄露检查、全面强度评估、更多服务和目录更新 |
| C01 | [Chromium、Firefox、WebKit 断网新标签页测试](verification.md)通过，同站点手动锁定通知已接入 | 品牌浏览器真机、跨重启、升级缓存、WebKit 模拟断网异常 |
| C08、C09 | Brave 从候选包加载扩展并通过合成表单检查。Safari 的 Mac 与 iOS 模拟器容器已启动，核对了扩展资源和权限 | Safari 真实页面填充、各商店正式分发 |
| C13 | [离线草稿](../OFFLINE.md)独立加密存储，联网按字段组确认，写后核对，保留其他设备的非冲突修改 | 离线新建、删除、附件修改、系统级离线填充 |
| C10 | 新增和编辑多个网址。扩展支持分步填写账号、密码和动态码，逐步手动授权。新建条目可取当前 HTTPS 来源。个人卡片和地址支持[逐字段确认](../EXTENSION.md)，Chrome for Testing 临时安装后实测通过 | 自动保存、跨域支付框、下拉框、第三方登录方式、商店安装和其他浏览器逐字段实测 |
| T01–T03、D01 | [团队管理](team-cli.md)支持按个人和读者组授权、访客担保与到期、撤权和检查交付记录。独立成员入口只接收授权密文 | 多用户私库、组织账户、身份验证、代用、自动轮换 |
| T06–T07 | [领取事件](teams-api.md)可按范围查询、分页和续取。撤销担保人前复查本人和访客的交付情况 | 无法证明本人解密，尚未包括完整登录和策略变更记录或 SIEM 集成 |

## 个人库与账户

| 编号 | 对照功能与官方来源 | 基线与证据 | 验收条件 |
|---|---|---|---|
| P01 | [登录、笔记、银行卡、身份、SSH 密钥](https://support.1password.com/item-categories/) | 已实现五类基础条目，[界面](../ui/app.js)和[读写](../ui/client.js) | 每类新增、修改、重新解锁、跨端读取与删除，逐字段比对 |
| P02 | [其他条目模板](https://support.1password.com/item-categories/) | 部分。[17 个三语模板](../ui/templates.js)生成带自定义字段的安全笔记。支持字段加密和备份往返，未形成独立文档类型。模板创建后按安全笔记编辑。 | 每类单独测创建、搜索、复制、导入和恢复。兼容端不能编辑的字段应保留或明确阻止写入 |
| P03 | [字段与分区](https://support.1password.com/custom-fields/)、[条目操作](https://support.1password.com/1password-com-items/) | 部分。[字段编辑](../ui/field-editor.js)可新增、修改、排序、移除文本、隐藏文本和布尔值。保留只读链接及未知类型。缺少分区、关联条目和放大显示。 | 可编辑、隐藏、重排和重新打开各类字段，链接目标删除后安全提示 |
| P04 | [搜索](https://support.1password.com/search-1password/)、[收藏与标签](https://support.1password.com/favorites-tags/) | 部分。[组合查询](../ui/tools.js)覆盖标题、账号、类型、标签层级、收藏和附件。支持从 1Password 导入的文本标签。缺少批量归类和标签树管理。 | 多语言组合筛选、嵌套标签、批量归类和取消收藏后跨端一致 |
| P05 | [多个库与集合](https://support.1password.com/collections/) | 缺失。外部服务配置与个人文件夹没有独立授权边界 | 同名条目分属不同账户与库，切换、复制、移动、全局搜索均遵守成员权限 |
| P06 | [密码生成](https://1password.com/features)、[未保存密码恢复](https://support.1password.com/recover-unsaved-password/) | 部分。[共享生成器](../ui/generate.js)已接入网页和 [CLI](../cli/generate.mjs)，可调长度、字符类别和 PIN。缺可记忆口令与生成历史，各发行包待验 | 各端验证长度、字符规则、随机来源和禁止组合。历史仅在解锁后可见，可清除，不进入日志 |
| P07 | [动态验证码](https://1password.com/features) | 已实现[条目 TOTP](../ui/totp.js)显示、复制及 CLI 读取。账户自身 MFA 另见 P14 | 用固定时钟验证时间边界和失效输入，锁定后清除显示，独立验自动填入 |
| P08 | [附件和独立文档](https://support.1password.com/files/) | 部分。[网页和 CLI 附件](../STORAGE.md)单个上限 1 MiB，缺少独立文档工作流 | 验证边界大小、二进制往返、权限变化、取消上传、下载票据失效和跨库恢复 |
| P09 | [历史版本](https://support.1password.com/item-history/)、[归档与最近删除](https://support.1password.com/archive-delete-items/) | 部分。支持可选加密旧密码、[归档和 30 天回收站](shelf.md)。编辑器中可把旧密码填回。仍缺完整条目版本历史。旧客户端和 remove 命令仍永久删除。备份不含归档与回收站。 | 改密后查看旧版本、还原、归档排除填充、删除后恢复、到期清理与永久删除均同步 |
| P10 | [外部共享链接](https://support.1password.com/share-items/) | 缺失。附件票据仅在已有会话中使用 | 测无需账户的限时分享、指定收件人验证、次数限制、撤销、到期与分享记录。清楚说明已复制的内容无法收回 |
| P11 | [安全检查与提醒](https://support.1password.com/watchtower/) | 部分。[本地检查](../ui/review.js)包括重复密码、少于 12 位、HTTP 网址、银行卡本月到期和过期。未验证弱密码强度、重复条目、泄露或网站对 MFA、通行密钥的支持。 | 每种风险分别用正反例，复核修复后消失、忽略与重新提醒。检查网络请求不发送条目明文 |
| P12 | [旅行模式](https://support.1password.com/travel-mode/) | 缺失个人与管理员控制 | 仅保留旅行许可库，核对客户端缓存、扩展、搜索与离线副本，显示未联机设备状态，恢复后核验条目 |
| P13 | [应急资料](https://support.1password.com/emergency-kit/)、[账户恢复码](https://support.1password.com/recovery-codes/) | 部分。[加密备份](../BACKUP.md)可恢复至新库。无遗忘主密码后的原库恢复，MFA 恢复码不能解开原库 | 新设备和丢失主设备分别演练，旧恢复凭据失效，实际解密抽样条目和附件，防止恢复资料误上传 |
| P14 | [账户安全与设备](https://support.1password.com/1password-glossary/)、[硬件第二因素](https://support.1password.com/security-key/) | 部分。账户支持 TOTP、恢复码、[单会话撤销](devices.md)、全端撤销、改密和账户删除。每个会话只代表一次登录。无实体安全密钥第二因素。 | 新设备须确认，错误因素、过期凭据与重复使用被拒绝。撤销单设备不影响其他设备，明确离线副本限制 |
| P15 | [账户密码与 Secret Key](https://1password.com/pricing/personal) | 缺失独立账户秘密这一层。当前采用[兼容的个人库协议](../SECURITY.md) | 新旧客户端共存和恢复路径须先独立评审，升级前后逐条验证，保留原库可恢复性 |
| P16 | [导入](https://support.1password.com/import/)、[导出](https://support.1password.com/export/) | 部分。[迁移](../MIGRATION.md)支持 Apple、1Password、浏览器 CSV、1PUX v3 部分类别及 Bitwarden 个人明文 JSON。自有加密备份有容量和类型限制 | 跨格式统计成功、重复和跳过，验证附件、历史、标签、文件夹、通行密钥和组织数据不能静默丢失。取消不写入 |
| P17 | [邮箱别名](https://support.1password.com/fastmail/)、[虚拟支付卡](https://support.1password.com/privacy-cards/) | 缺失合作服务接入 | 分别以授权沙箱验证创建、填入、管理和解绑。无服务或地区资格时说明限制 |

## 客户端与系统集成

以[官方系统要求](https://support.1password.com/system-requirements/)和[浏览器说明](https://support.1password.com/getting-started-browser/)为平台清单。每个平台独立检查安装、旧版升级、首次解锁、同步、后台隐私、主动锁定、撤权与卸载。中文、英语、日语逐一覆盖键盘导航、长文本和错误提示。新增语言另列实测记录。

| 编号 | 目标平台 | 基线与证据 | 附加验收 |
|---|---|---|---|
| C01 | Web | 部分。[同一套界面](../ui/)已有 Chromium 合成回归，其余引擎待验 | Chrome、Edge、Brave、Firefox、Safari 分别实测正常与无网络打开、升级缓存、跨标签退出和下载 |
| C02 | macOS | 部分。[历史公证包](verification.md)覆盖 Apple Silicon，[Touch ID](../NATIVE.md)待签名真机验证 | Intel 与 Apple Silicon 分别安装、公证回读，验证指纹变更、系统锁屏、菜单栏和系统填充 |
| C03 | Windows 桌面 | 部分。Windows x64 可生成 NSIS 安装包。安装与窗口检查见[桌面工作流](../.github/workflows/desktop.yml)。未完成签名、系统解锁、升级及商店验证。 | x64、ARM64 分别验证签名安装、升级、Hello、快捷键和卸载后数据处理 |
| C04 | Linux 桌面 | 部分。Ubuntu 24.04 x64 已验证 DEB 安装与可见窗口。未验证其他发行版、登录操作、桌面密钥环及升级。 | 目标发行版分别验证安装更新、桌面密钥环、系统锁定和窗口切换 |
| C05 | iPhone、iPad | 待验。[凭据提供扩展](../IOS.md)已有源码与历史签名检查 | 两类真机分别安装商店候选包，在原生应用与 Safari 验证密码、验证码、Face ID、取消、横竖屏和重启 |
| C06 | Android | 部分。[旧版真机](../ANDROID.md)完成特定应用密码填充。新版生物识别与通行密钥待验 | 不同系统及厂商实测签名关联、原生应用、浏览器、后台、更新及凭据提供方切换 |
| C07 | watchOS | 缺失 Apple Watch 应用及手表解锁路径 | 配对、仅选定条目、离线锁定、取消配对与丢失设备处理 |
| C08 | Chrome、Edge、Brave 扩展 | 部分。[MV3](../EXTENSION.md)支持 Chrome、Edge 手动填充，Brave 待验 | 各浏览器从实际发布渠道安装，核对最小权限、解锁、跳转、域名匹配和版本更新 |
| C09 | Safari、Firefox 扩展 | 部分。Firefox 153+ 专用包在 Firefox 161 中临时安装、建库、保存和重登通过。未验证实际站点填充或 AMO 签名。Safari 独立扩展待实现。 | Safari 在 macOS、iOS、iPadOS 分测，Firefox 独立签名安装并验证平台权限 |
| C10 | [自动保存和填充](https://support.1password.com/getting-started-browser/)、[站点规则](https://support.1password.com/autofill-behavior/) | 部分。只对匹配 HTTPS 来源显式填入登录。缺多步、自动保存更新、卡片、地址、API 凭据和第三方登录方式记忆 | 合成站点分别验证保存、更新、同站多账号、验证码、第三方提供商、拒绝不可信页面。不得降低已有来源约束 |
| C11 | [快速访问与系统填充](https://support.1password.com/quick-access/) | 部分。应用内搜索与扩展快捷键已实现，缺系统级快捷面板及跨应用填入 | 每个桌面系统核对目标应用身份、焦点切换、复制后超时清理及不覆盖用户新剪贴板 |
| C12 | [网站通行密钥](https://1password.com/features) | 部分。[iOS](../IOS.md)和[Android](../ANDROID.md)设备绑定实验。无跨设备同步、浏览器端保存填入或完整迁移 | 真机注册、重登、删除、换机恢复、域名与应用关联不符时拒绝，明确不可迁移凭据 |
| C13 | 离线与联网恢复 | 部分。[离线快照](../OFFLINE.md)可选且只读，无离线编辑和冲突合并 | 分端验证断网重启、撤销后再联网、缓存过期、并发修改与失败重试，禁止旧副本覆盖新数据 |
| C14 | [CLI](https://www.1password.dev/cli) | 部分。macOS 和 Linux 的 ARM64、x64 分别安装并执行 CLI 合成流程。Windows x64 和 ARM64 验证 ZIP 哈希、架构、三种命令入口和 PIN。Windows 登录、升级和程序授权尚未验收。 | 三系统分别验证安装、升级、摘要、非交互拒绝、三语、旧命令及配置兼容 |

## 家庭、组织和服务端

[家庭权限](https://support.1password.com/explore/families/)与[企业管理](https://support.1password.com/explore/business/)分别验收。多人功能须用两个组织、不同权限成员和外部访客执行。只隐藏按钮不能通过，服务端请求、搜索结果、附件、通知和导出都要验证。

| 编号 | 对照功能与官方来源 | 基线 | 验收条件 |
|---|---|---|---|
| T01 | [家庭与指定成员共享](https://support.1password.com/family-sharing/) | 缺失 | 邀请、确认、退出和移除可追踪。家庭成员只读被授权库，组织者不能直接打开个人私库 |
| T02 | [家庭组织者](https://support.1password.com/family-organizer/)、[访客](https://support.1password.com/guests/) | 缺失 | 组织者协助恢复、代理人接替、访客限库和转正式成员分别测试，恢复后旧会话失效 |
| T03 | [用户组、角色与库权限](https://support.1password.com/explore/business/) | 部分。[权限判断](team-policy.md)及[演示路由](team-audit.md)已接入，默认关闭。仅使用服务端合成数据，未提供真实多用户组织权限与密钥分发。 | 对成员、组和访客分别验查看、取值、修改、删除、分享、导出、管理权限。组变更、拒绝规则和过期立即生效 |
| T04 | [企业策略和 SSO](https://support.1password.com/explore/business/) | 缺失 | 覆盖身份提供方登录、首次设备注册、强制 MFA、锁定规则、禁用用户、身份服务不可用和应急管理员恢复 |
| T05 | [自动开通与目录同步](https://1password.com/pricing/business) | 缺失 | 逐项记录 Entra ID、Okta、Google Workspace、OneLogin、Rippling、JumpCloud 等适配结果。SCIM 开通、改组、停用和重复事件需幂等 |
| T06 | [安全仪表板和报告](https://support.1password.com/reports/) | 缺失 | 按库、成员、服务账号核对使用记录、风险、域名事件及未管理凭据。没有数据和数据过期必须单列，不能算作安全 |
| T07 | [审计和事件接口](https://www.1password.dev/events-api/v3) | 缺失 | 分页、时间范围、最小授权、断点续取、重复消费与 SIEM 回读。抽查授权变更、登录、条目使用，日志不含秘密 |
| T08 | [MSP 管理与组织权益](https://1password.com/pricing/business) | 缺失 | 托管商跨客户切换、委派管理、解除关联、家庭权益与工作数据隔离。席位、试用及支持服务另需运营验收 |

以下是 KeyTomo 自托管与兼容性要求，也适用于所有新增功能。

| 编号 | 服务能力 | 基线与证据 | 验收条件 |
|---|---|---|---|
| S01 | Cloudflare 安装与升级 | 已实现[个人部署流程](../CLOUD.md) | 新账号、未授权、已登录多账号、额度不足、升级中断分别复跑。读回部署版本、资源归属和旧库内容，验证可回退 |
| S02 | 同步、冲突和通知 | 部分。[版本控制](../worker/entries.js)、[实时通知](../worker/notifications.js)存在。兼容写入可无版本，缺后台移动推送 | 测离线重连、两端并发、删除冲突、附件更新、撤权后通知停止。旧客户端不得静默覆盖新字段 |
| S03 | Bitwarden 客户端直连、旧 bwu | 部分。[记录](verification.md)覆盖指定版本官方 CLI、Chrome 扩展及旧 bwu 的个人登录项 | 官方桌面、移动、浏览器和 CLI 分别验证登录、MFA、双向编辑、附件、通知和退出。外部 Bitwarden 服务连接与连入 KeyTomo 分开验收 |
| S04 | 备份、密钥与灾难恢复 | 部分。[个人备份](../BACKUP.md)不包含部署配置、会话及设备通行密钥 | 隔离环境恢复数据库、附件和必要部署材料，确认备份时间、数量、逐项可解密。升级回退和恢复失败都要有通知 |
| S05 | 组织、库、设备和机器身份隔离 | 缺失。[会话](../worker/auth.js)仍按单所有者处理 | 两租户、多个库、会话撤销、成员离职、密钥更替、遗留离线副本全部覆盖。未经授权的跨组织操作不得改变数据或透露条目内容 |

## 开发者、环境变量与 AI

| 编号 | 对照功能与官方来源 | 基线 | 验收条件 |
|---|---|---|---|
| D01 | [CLI 条目、库、用户及秘密引用](https://www.1password.dev/cli) | 部分。[个人库命令](../cli/bwu.mjs)与单次授权可用。缺组织管理、引用解析、模板注入与 Shell 插件 | 验脚本输出契约、歧义引用、运行时注入、撤权、终端历史和子进程日志。仅经授权的目标可获取值 |
| D02 | [SSH Agent、Git 签名和公钥填入](https://www.1password.dev/ssh) | 部分。能存 SSH 条目，缺代理和签名操作链 | 合成密钥完成连接、提交及标签签名，验证目标、拒绝和过期，私钥不落明文文件 |
| D03 | [共享环境与本机挂载](https://www.1password.dev/environments) | 缺失 | 开发、测试、生产三套同名变量分开授权。分测查看名称、读取值、运行应用、修改和授权。挂载、卸载、锁定、异常退出后检查残留 |
| D04 | [环境集成](https://www.1password.dev/environments) | 缺失 | 验 CLI、SDK、IDE 和代理钩子，独立验证 AWS Secrets Manager 同步、失败告警及重新同步 |
| D05 | [服务账号](https://www.1password.dev/service-accounts)、[Connect](https://www.1password.dev/connect) | 缺失 | 按库签发、限制操作、轮换与吊销，隔离机器访问。连接服务重启、上游中断、缓存失效和授权变化均可复核 |
| D06 | [SDK](https://www.1password.dev/sdks)、[CI/CD 和基础设施](https://www.1password.dev/) | 缺失 | 各语言客户端、GitHub Actions、Kubernetes、Terraform 与 IDE 各自用最小样例跑通，并核对取消、重试和日志脱敏 |
| D07 | [AI 工具与浏览器代理](https://www.1password.dev/security-for-ai) | 部分。[本机 run](AGENT.md)逐次批准，将明文交给受信进程。缺 MCP、编辑器插件、浏览器代理及沙箱接入 | 绑定调用者、条目、来源、会话、次数和有效期。批准动作完成，未批、跨站和重放失败。检查模型输入输出、日志和追踪记录 |
| D08 | [Credential Broker 公开预览](https://www.1password.dev/brokered-access) | 缺失 | OIDC 工作负载身份换取短时限定权限，验证受众、任务边界、到期和吊销。与长期服务令牌分开测 |

## 企业独立产品与额外目标

[Unified Access](https://1password.com/platform)和[企业方案](https://1password.com/pricing/enterprise)还列出以下产品能力。保留单独的验收记录，避免用个人密码库测试覆盖企业系统。

| 编号 | 范围 | 基线 | 验收条件 |
|---|---|---|---|
| E01 | SaaS Manager | 缺失 | 用授权测试目录核对应用发现、账号归属、席位占用、重复订阅、回收和离职复查 |
| E02 | Device Trust | 缺失 | 设备登记、健康规则、访问阻止、整改、恢复和例外期限均有记录 |
| E03 | Privileged Access | 缺失 | 在隔离云资源或数据库上验证按任务短时审批、会话归属、到期自动收回和审计 |
| E04 | AI 应用发现、用量与费用 | 缺失 | 从合成账单和受管设备核对团队、模型、用户、代理归属，未知和迟到数据单列 |
| E05 | 凭据治理及统一审计 | 缺失 | 人、代理和机器访问都可关联申请人、实际调用者及授权依据，撤销后复查。不得把有权限推断为已经取值 |
| K01 | KeyTomo 额外目标，轮换和中断恢复 | 缺失产品集成 | 使用可同时启用两版的合成服务。逐处切换、强制中断后恢复或回退，保留外部改动。独立服务记录覆盖完整任务周期前不得停旧。缺少回执、仍有旧请求或范围发生变化时必须阻止停旧 |

## 什么条件下可以标为发布完成

1. **功能**。每一行按客户端和服务端分别附用例。跨端流程至少在两台设备间往返。不能用模拟器替代生物识别、硬件通行密钥或系统自动填充真机记录。
2. **安全**。使用隔离测试库运行[现有回归](../.github/workflows/verify.yml)，补齐组织隔离、权限撤销、日志隐私、恢复演练、供应链及应用后台保护。按[安全边界](../SECURITY.md)完成独立评审、修复和复测，保留未消除风险清单。
3. **发布**。按[分发说明](PACKAGING.md)记录版本和摘要。桌面、移动、扩展、CLI 分别从目标渠道重新获取并安装，核验签名与升级。服务端及 Web 回读部署版本，执行兼容登录、写入和恢复检查。提审、审核通过、公开可安装是三个状态。
4. **证据**。在[验证记录](verification.md)按编号附日期、提交、系统与架构、可重新取得的产物、测试结果和例外。只有对应范围实测通过才更新状态，不能把本表当作发布证明。
