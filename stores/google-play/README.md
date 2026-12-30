# KeyTomo · Google Play 提交准备

2026-12-31。仅为材料包。没有注册、登录、付费、上传、选择地区或提交审核。注册和最终申报由账号持有人完成。这里的「已核对」指仓库源码或 Google 官方文件，安装包、线上 URL 和 Console 表单另行验收。

## 文案与素材

在仓库根目录用 Node.js 24.2+ 运行。第一条仅验证文案，不写文件。第二条在构建机生成文字与图片，不登录任何服务。

```sh
node stores/google-play/build.mjs --check-text
node stores/google-play/build.mjs
```

| 产物 | 用途 |
| --- | --- |
| `dist/google-play/icon.png` | 512 × 512，32 位 RGBA PNG，完整方形，不预切圆角，无外部阴影，最大 1 MiB |
| `dist/google-play/feature-graphic.png` | 默认英文横幅，1024 × 500，24 位 RGB PNG，无透明通道 |
| `dist/google-play/<locale>/feature-graphic.png` | 三种语言的横幅，共用官网插画，分别使用 KeyTomo、一串、キートモ 字标 |
| `dist/google-play/<locale>/{title,short-description,full-description}.txt` | 各语言可直接复制的应用名、简短说明、完整说明 |

默认语言可选英语（美国），其他语言作为翻译添加。脚本从 [共用文案](../listing.json) 读取描述，用 [Play 文案](listing.json) 补充 Android 专属内容。只向 Google Play 提交对应 txt，不要复制其他商店的 keywords 或 subtitle。请用 Console 字符计数器做最终核对。[名称和说明上限为 30、80、4000 字符](https://support.google.com/googleplay/android-developer/answer/9859152?hl=en)。

| 语言目录 | 应用名 | 简短说明 |
| --- | --- | --- |
| en-US | KeyTomo Password Manager | Connect to your own vault to manage logins, notes and verification codes |
| zh-CN | 一串 KeyTomo 密码管理器 | 连接自己托管的密码库，管理登录账号、安全笔记和动态验证码 |
| ja-JP | キートモ KeyTomo パスワード管理 | 自分で運用する保管庫に接続して、ログイン情報やメモ、認証コードを管理 |

脚本复用 [site/draw.mjs](../../site/draw.mjs) 的原始绘图函数，检查 PNG 格式、尺寸、CRC、像素回读和图标字节数。交付前逐张检查横幅裁切、文字留白和缩略图辨识度。不要把排名、限时促销、下载量或未获认证的安全标识放上去。参照 [Google Play 图片要求](https://support.google.com/googleplay/android-developer/answer/1078870?hl=en) 和 [图标规范](https://developer.android.com/distribute/google-play/resources/icon-design-specifications)。

### 手机截图由构建负责人另备

每个目标语言提供 2–8 张当前 Android 版本的真实界面，每张不超过 8 MB，JPEG 或无透明通道的 24 位 PNG，边长 320–3840 px，长边不超过短边的两倍。推荐每种语言 4 张 1080 × 1920 竖图。标题、文案和截图语言应一致。针对其他设备形态，按上面图片要求另行验收。

1. 使用一次性合成密码库展示搜索与同站多账号。
2. 展示登录项详情，隐藏密码、验证码、密钥及账号恢复材料。
3. 展示重复密码检查或密码生成，不显示任何真实凭据。
4. 展示迁移预览，只显示虚构来源和计数。

发行代码在敏感窗口使用 FLAG_SECURE。由构建负责人准备只含合成数据、界面和功能一致的截图环境。截图环境不得进入发行包。不要用桌面网页、其他平台截图或手绘界面冒充 Android 真机。核对通知栏、键盘、个人头像、服务器域名和二维码。

## Console 设置草案

| 项目 | 设置或处理方式 |
| --- | --- |
| 商品 | 应用，工具（Tools），免费，无广告，无应用内购买，无订阅。由持有人再核对最终 AAB 和 Play 配置 |
| 定价 | 免费发布后，同一应用不能直接改为付费下载。核对 [定价规则](https://support.google.com/googleplay/android-developer/answer/6334373?hl=en) |
| 支持邮箱 | leeguooooo@gmail.com |
| 官网 | https://keytomo.leeguoo.com/ |
| 隐私政策 | https://keytomo.leeguoo.com/en/privacy/ |
| 账户删除 | https://keytomo.leeguoo.com/en/privacy/#delete-account |
| 包名 | 当前 Tauri 源配置为 `com.leeguooooo.bwupreview`。请以最终 AAB manifest 为准。首次上传前由持有人确认是否沿用此预览标识，注册后不可随意更换 |
| 登录限制 | 需要用户自托管的 HTTPS 服务。选「部分或全部功能受限」，提交 [英文审核说明](review-access.md) 和专用测试环境信息 |
| 数据安全与权限 | 先核对 [Data safety 与权限说明](data-safety.md)，再根据最终 AAB 和运营方式填表 |
| 发布范围 | 先选明确通过核对的地区，不自动选择全球或未来新增地区。语言支持和地区分发相互独立 |

### 地区与资格

免费、无广告、无内购是产品方案，不能据此认定所有地区都没有额外义务。可先评估日本、美国，两地均为候选，不是已确认的免资质地区。日本的特商法附加信息条款针对付费或内购，仍需确认其他适用规则。美国需核对加密软件出口和适用地区限制。其他国家和地区先不勾选；尤其对有额外本地申报、年龄验证或代表人要求的市场，在确认适用性之前保持关闭。逐项查看 [Google 各地区要求](https://support.google.com/googleplay/android-developer/answer/6223646?hl=en-en)。开发者身份、商家身份与适用法律由账号持有人判断，不能以地区筛选代替 [Trader 申报](https://support.google.com/googleplay/android-developer/answer/17594752?hl=en-722)。

## 提交前逐项核验

以下都是待办，不能因为生成素材而视为已通过。

- [ ] 账号持有人自行注册、核实身份和对应账号类型，完成必要的设备验证、联系方式和开发者资料。免费应用不等于免开发者注册费用。对 2023 年 11 月 13 日之后创建的个人开发者账号，核对 [封闭测试要求](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en-CA-3)，适用时至少 12 名测试者连续选择加入满 14 天后申请正式发布权限。
- [ ] 核对最终 AAB 的 applicationId、versionName、递增且未使用的 versionCode、支持的 ABI、最低系统版本和 [目标 API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en-en)。当前普通手机新应用以 Android 16（API 36）或更高为准，提交当天复核 Console。Tauri 源配置 minSdk 为 28，不能据此声称所有原生功能都支持 Android 9。
- [ ] 由授权人员在安全环境执行签名，核验 [Play App Signing](https://developer.android.com/studio/publish/app-signing)。分清上传证书、Play 分发证书和已有预览 APK 的证书。检查测试轨安装、升级和应用数据是否保留，签名不兼容时不得要求用户无备份卸载。包含原生库，需检查 [16 KB 内存页兼容性](https://developer.android.com/guide/practices/page-sizes)。
- [ ] 只读检查最终安装包。运行 `bundletool validate --bundle=path/to/app.aab` 与 `bundletool dump manifest --bundle=path/to/app.aab --module=base`，检查动态模块、最终权限、查询范围、服务限制、明文连接、备份和调试标志。用 Play 内部测试安装真实分发的 split APK，再核对权限、崩溃和启动。不要将独立 APK 当作 AAB 的验证结果。
- [ ] 在测试库核对创建、登录、同步、MFA、取消、离线、导入、自动填充和删除。Android 12+ 密码填充与 Android 14+ 本机通行密钥分别验收。通行密钥如未验收，不把成功注册和签名写进商店卖点。
- [ ] 用未登录浏览器和无 App 设备检查三个官网 URL，特别核对隐私页内删除锚点、可实际提出删除请求的途径、应用内隐私入口和客服邮箱。旧服务端不支持删除时需明确升级指引。
- [ ] 完成 [应用内容申报](https://support.google.com/googleplay/android-developer/answer/9859455?hl=en)、IARC 分级、目标受众、广告、健康、政府、新闻、数据安全、App access 和 [金融功能申报](https://support.google.com/googleplay/android-developer/answer/13849271?hl=en)。产品用于保存银行卡资料，不办理支付、贷款、投资或转账。按最终功能核对无金融服务。受众年龄和是否面向儿童由持有人按实际设计决定，插画不得代替年龄评估。
- [ ] 根据审核用演示服务和正式产品的实际数据处理方式复核披露，确认英文审核凭据可长期复用、不同地区可访问且测试人员不会互相锁定。确认网址、素材、版本和分发地区后再由持有人提交。
