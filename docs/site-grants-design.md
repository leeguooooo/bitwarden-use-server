# 网站登录授权接口

状态：代理、命令和 Mac App 里的确认窗口已写好，还没有发布，chrome-use 那边在做。发布条件满足前只用合成数据。

所有者对一个条目、一个网站和一个项目确认一次，之后 chrome-use 可以在这个网站取用这个条目来登录，直到到期或收回。可以在 Mac 上确认，也可以在配对过的手机上确认。首版只支持 macOS 13+。Mac 上弹触控 ID 的那几步还没有实测。

## 组成

| 部分 | 做什么 |
| --- | --- |
| KeyTomo.app（开发者签名版） | 解锁密码库，展示授权内容，请本人用触控 ID 或 Mac 登录密码确认 |
| 常驻代理（随 App 安装，登录 Mac 后启动） | 保存授权，核对调用方，交付字段，写记录 |
| `keytomo` 命令 | 发起申请、查状态、列授权、收回、查记录。拿不到密码和动态码 |
| chrome-use | 唯一能取到字段的一方 |

## 授权怎么存

- 发放时只取出这一个条目的用户名、密码、动态码种子和网址，整份存进 macOS 数据保护钥匙串，每份授权一条。不保存主密码和密码库密钥，别的条目不受影响。
- 这些钥匙串条目绑定 KeyTomo 的签名访问组，仅限本机，不同步。重启后登录过一次 Mac 就能用，之后锁屏也能用。
- 期限由本人选：只限这次、今天（到当地零点）、以后都可以。选“以后”的，每登录成功一次续 90 天，90 天没用过就作废。每份授权每天最多取用 20 次。同一网站在一次任务里最多登录一次，由调用方带任务编号。
- 编号是会话自己给的，所以另外按网站停：上一次取用没有回报登录成功，这个网站就停住，错误码是 `held`，换编号也一样。再申请一次，本人可以选“再试一次”，手机和 Mac 都行。没人回答时一小时后自己恢复。连续三次没成功，授权作废。
- 可以只给一次：用过后密码马上删除，只留这次登录要的动态码，最多 10 分钟。银行、付款和密码库的域名强制只给一次，名单写在 `macos/agent/Core.swift`，不会全。别的网站由本人选。
- 授权可以带项目名。项目名是会话自己报的，代理核实不了，只用来分开列出和分开收回，挡不住会话冒用别的项目名。
- 2027-01-01 用合成数据在 macOS 27.0.1 验证：未签名程序、同团队签名但没有访问组的程序、`security` 命令都读不到，伪造权限的程序被系统终止，调试器无法附加。
- 收回时删除保存的密码和种子，下一次取用立即被拒绝。已经交给浏览器的值收不回来。
- 在别的设备改了密码，要等这台 Mac 上的 KeyTomo 解锁并同步后，授权里的密码才会更新。旧密码登录失败后，这份授权标为 `stale`，不再交付；同步到新密码后自动恢复，也可以重新确认。从密码库删掉登录，对应的授权一起收回。首版不能从其他设备收回，只能在这台 Mac 上收回。

## 在手机上批准

式神手机版显示申请，本人刷脸或按指纹后签名。式神只负责转送，核对由代理做。

1. **配对。** 手机生成一把存在安全芯片里的 P-256 钥匙，每次使用都要本人验证。`grant pair` 把公钥交给代理，代理弹出触控 ID，窗口里有一串由公钥算出的 12 位代码。本人核对它和手机上显示的一致。不核对的话，会话可以把公钥换成自己的。最多配对 5 部。
2. **申请。** `grant request` 返回 `payload`，一段 JSON 文本，含 Mac 名称、项目、网站、登录框来源、条目标题、打码的用户名、会话说的原因、可选项、随机数和到期时间。标题和用户名来自密码库，不听申请方的。密码和动态码不会到手机。
3. **回答。** 手机对 `keytomo-answer-1\n<payload>\n<选项>\n<手机编号>` 签名（ECDSA-SHA256，DER）。代理用自己留的 payload 核对，改一个字就不通过。30 分钟内有效，用一次就作废，没人答等于没同意。

KeyTomo 锁着时，代理手里没有未授权的密码，批了也交不出来。所以本人可以预先设置：除银行、付款、密码库以外都可以，或者自己选几条。设置时要触控 ID。选中的登录会另存一份在同一个钥匙串访问组里，手机批准后才放行。

**这份备用的登录在 KeyTomo 锁着时也在。** 能读到它的是 KeyTomo 代理和存有本团队签名证书的程序，见下一节。选“除……以外都可以”时，以后新加的登录自动放进去。改密码和删登录会在下次解锁同步时跟着改。名单不会全，能动钱的网站要本人自己留意。没有预先放进去的登录，手机批准后等 KeyTomo 解锁才生效。

## 挡得住什么

| 同一用户下的会话尝试 | 结果 |
| --- | --- |
| 读磁盘上的文件、复制到别的电脑 | 授权在钥匙串里，不在普通文件里，条目仅限本机 |
| 用 `security` 命令或自己写的程序读钥匙串 | 系统按签名拒绝 |
| 冒充 chrome-use 连接代理 | 代理用系统提供的进程凭证核对签名团队和标识，不符即拒绝 |
| 自己运行命令发放授权 | 只能弹出申请，没有本人的触控 ID、Mac 登录密码或手机签名就不会生效 |
| 伪造、改动或重放手机的回答 | 签名、随机数和到期时间对不上，拒绝 |
| 换掉配对时的公钥 | 两边代码不一致，要靠本人核对发现 |
| 改记录文件 | 记录带校验链，能发现改动，但拦不住删除整个文件 |

以下情况挡不住：

- **会话能操作浏览器。** 密码填进网页后，能执行页面脚本的会话就可能读到它，也可能在正确的网站上改页面。需要 chrome-use 在填写后禁止读取密码框、截图和请求正文，直到离开登录页。会话若绕开 chrome-use 直接连浏览器调试端口，仍然可能读到。
- 会话在授权有效期内可以登录这个网站，登录后能做的事不受 KeyTomo 限制。
- 知道 Mac 登录密码的人，以及取得管理员权限的程序。
- **存有本团队开发者签名证书的 Mac。** 能使用这张证书的会话可以签出一个同权限的程序，读到授权内容，也能冒充 chrome-use。只影响维护者自己的开发机，普通用户的电脑没有这张证书。
- Linux 和 Windows 没有同等的按程序签名隔离方式，首版不提供无人值守授权。

所以能承诺的是“正常流程里密码不经过 AI”，不能承诺“恶意会话一定拿不到”。

## 命令

全部支持 `--json`，单行输出，带 `"v":1`。

```text
keytomo status
keytomo accounts --site https://github.com
keytomo grant request --site https://github.com --item <UUID> --project <名字> --reason <原因>
keytomo grant wait <REQUEST_ID> --timeout 120
keytomo grant list
keytomo grant revoke <GRANT_ID>
keytomo grant log [--after N]
keytomo grant pair --device <UUID> --name <手机名> --key <BASE64>
keytomo grant devices
keytomo grant unpair <UUID>
keytomo grant answer <REQUEST_ID> --choice once|today|always|retry|deny --device <UUID> --signature <BASE64>
```

`grant request` 打开 KeyTomo.app 的确认窗口，返回 requestId、kind（sign_in 或 retry）、phone（能不能在手机上批）和 payload。已经有可用的授权时直接返回 `"state":"allowed"`。`grant answer` 返回 allowed、denied、waiting 或 locked，后两种表示已批准，等 KeyTomo 交出这条登录。式神 App 里的点击可以发起申请，但不能代替确认，因为有辅助功能权限的会话也能点按钮。

```json
{"v":1,"ok":true,"state":"locked","reason":"vault_locked","grants":2}
```

state 取值为 `not_setup`、`locked`、`ready`、`unreachable`。没有安装时命令不存在，由调用方判断。`locked` 只表示不能发放新授权，已有授权照常可用，看 grants。

```json
{"v":1,"ok":true,"scope":"granted","accounts":[{"item":"00000000-0000-4000-8000-000000000000","title":"GitHub","username":"t***r@example.org","totp":true,"passkey":false,"grant":"active"}]}
```

密码库锁着时 scope 为 `granted`，只列已授权的条目。解锁时为 `vault`，列出该网站的全部条目。

grant list 每行含 id、item、title、site、createdAt、expiresAt、state（active、expired、revoked、stale）、usedToday、term、project、held 和 totp。grant log 每行含 seq、at、grant、site、item、fields、caller、outcome。caller 是会话自己报的名字，未经核实。

## 取用接口

chrome-use 连接 `~/Library/Application Support/KeyTomo/agent.sock`，每行一个 JSON。代理核对连接方的签名。KeyTomo.app 发送密码前也会核对代理的签名。

```json
{"v":1,"op":"fill","requestId":"<UUID>","site":"https://github.com","frame":"https://github.com","item":"<UUID>","fields":["username","password"],"task":"<UUID>","project":"项目名","caller":"会话名"}
```

```json
{"v":1,"ok":true,"grant":"<UUID>","values":{"username":"…","password":"…"}}
```

- 出现动态码输入框后再单独请求 `"fields":["totp"]`，返回当前码和 expiresAt，不返回种子。
- site 和 frame 必须与本人确认过的来源完全一致，含协议、主机名和端口。不匹配子域名和相似域名。登录框嵌在另一个域名里时，确认窗口会把两个来源都列出来。
- 填完后 chrome-use 发 `{"op":"outcome","requestId":"…","result":"signed_in|accepted|rejected|unknown"}`，写入记录。accepted 表示网站收下了密码，还要短信码这类只能由人完成的步骤：照样停一小时，但不计入连续三次。rejected 会把授权标为 stale，不自动重试。
- 通行密钥首版不支持。后续可以加一个只返回签名结果的操作，不导出私钥。

## 错误码

| 退出码 | code | 含义 |
| --- | --- | --- |
| 0 | | 成功 |
| 2 | bad_request | 参数错误 |
| 10 | not_setup | 还没建库或没连接 |
| 11 | locked | 需要先在 App 里解锁 |
| 12 | unreachable | 服务或本机代理连不上 |
| 20 | no_grant | 没有授权 |
| 21 | expired | 授权到期 |
| 22 | revoked | 已收回 |
| 23 | stale | 密码可能已改，需要重新确认 |
| 24 | site_mismatch | 网站与授权不一致 |
| 25 | caller_denied | 调用方签名不符 |
| 26 | rate_limited | 超过当天次数，或这次任务已在该网站登录过 |
| 27 | held | 上一次登录没有确认成功，先停着。重新申请可以选再试一次 |
| 30 | canceled | 本人取消或确认超时 |
| 31 | waiting | 还没有人回答 |
| 40 | unsupported | 当前系统或条目不支持 |
| 1 | internal | 其他错误 |

## chrome-use 需要改的

1. `auth login` 增加 `--keytomo`，沿用 `--item`、`--totp`、`--no-submit`。密码管理器配置增加 `keytomo`。
2. 由已签名的 chrome-use 进程直接连接上面的套接字，不经过子进程环境变量。同一用户的其他进程有可能读到环境变量。
3. site 和 frame 从浏览器读取，不接受命令行传入。浏览器忽略证书错误、改写了域名解析或挂了会话指定的代理时，拒绝取用。
4. 密码还在页面上时，拒绝读取密码框的值、执行页面脚本和导出 HAR，页面显示明文时拒绝截图。请求正文不记录，直到登录页被替换。
5. 填写前，如果这个会话在页面里跑过脚本，先重新打开登录页。会话改写过网络响应或加过启动脚本时拒绝取用。
6. 已登录又要求输入密码的页面（二次确认、改密码、安全设置）不取用。只能按网址和表单判断，会有漏。
7. 错误码原样放进现有的 needs / next 输出，登录被拒后不重试，并回报 outcome。
