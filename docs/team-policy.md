# 团队权限与离职复查

`worker/team-policy.js` 提供两个纯函数。输入仅含团队关系、资源标识、版本和事件元数据。函数不读取密码，不执行撤权或轮换，也不写数据库。当前个人库路由没有接入此模块。

## 如何决定一次请求

调用 `decideTeamAccess(snapshot, request, nowMs)`。服务端从已认证会话确定成员和组织，从目标记录取得资源 ID，按实际操作选动作。时间由服务端提供。只在返回值的 `allowed === true` 时允许**本次**动作。

```json
{
  "orgId": "demo",
  "memberId": "alex",
  "resourceId": "alpha",
  "action": "use"
}
```

```json
{
  "allowed": true,
  "reason": "allowed"
}
```

上述结果假设存在有效的 use 允许规则，且没有匹配的拒绝规则。拒绝原因包括 `not-granted`、`explicit-deny`、`inactive`、`sponsor-inactive` 和 `invalid-input`。这些原因供内部诊断，不应向未授权者暴露成员或资源是否存在。

| 动作 | 授权范围 |
| --- | --- |
| read | 读取明文 |
| use | 由受控执行器使用，调用者只接收允许返回的业务结果 |
| rotate | 更换指定资源当前的版本 |
| grant | 管理指定范围的授权 |

四个动作互相独立。成员与组的规则一起计算，密码库 ID、环境、动作都须相同。规则中 `resourceId` 为 null 时覆盖该库该环境的全部资源，否则只匹配这一项。命中任一有效拒绝规则就拒绝。没有匹配的允许规则也拒绝。过期边界为 `nowMs >= expiresAt`。访客还要求担保员工处于有效状态。

## 快照约定

快照来自服务端同一次一致性读取。只传普通 JSON 数据对象和完整数组，以下字段均必填，不接受扩展字段。所有 ID、环境和版本为 1 至 128 位区分大小写的字符串，以 ASCII 字母或数字开头，后续还允许点、下划线和连字符。时间均为非负安全整数，单位是 Unix 毫秒。

顶层含 `orgId`、布尔值 `historyComplete` 以及下表五个数组。每行另有相同的 `orgId` 和所在数组内唯一的 `id`。保留停用成员及历史事件引用的资源，避免引用悬空。

| 数组 | 每行其他字段 | 限制 |
| --- | --- | --- |
| members | kind, active, expiresAt, sponsorId | active 为布尔值。employee 的担保人为 null，过期时间可为 null。guest 必须有到期时间和同组织 employee 担保人 |
| groups | memberIds | 组员 ID 不重复，不支持嵌套组 |
| resources | vaultId, environment, version | version 是当前有效版本，轮换后换用未曾使用的 ID |
| rules | subjectType, subjectId, vaultId, environment, resourceId, action, effect, expiresAt | 主体为 member 或 group，效果为 allow 或 deny，永不过期填 null |
| events | memberId, resourceId, version, kind, at | kind 取 created、retrieved、used，时间不晚于 nowMs |

成员、组和资源引用须在同一组织内。单项规则的库与环境须与资源一致。日志是否完整由调用方确认，缺少依据时传 false。该字段只影响复查，不会自动禁止一切访问。

## 人员离开后如何复查

由有权限的管理员使用 `reviewTeamDeparture(snapshot, { orgId, memberId }, nowMs, previousSnapshot = null)`。这里的 memberId 是被复查者。管理员身份与权限须由调用方另行校验。

- `permissions` 列出当前有效权限，`evidence` 保留该成员的历史事件。可以读取和实际取过分开展示。
- `tasks` 包括停用成员、退出组、移除个人允许规则、复查其担保的访客。保留组规则和显式拒绝，避免影响他人或意外放宽权限。
- 当前版本有创建或取明文记录时建议轮换。仅有使用记录不会推断出已读明文。有读取权但缺少取用证据时建议核实。历史不完整时始终增加调查任务。
- 初次调用 `added` 为 null。再传入此前的完整快照时，返回本次新增任务。新旧清单都按同一个 nowMs 判断授权，已到期的历史权限无法从有效权限中还原。请在撤权前保存首次清单，持续跟踪未处理项。此前仍可推断的读取风险在撤权后保留到版本变化或升级成轮换任务。
- 输入无效、组织不一致或此前任何事件被删改时抛出 `TypeError('invalid-team-policy')`。停止复查并报告数据异常，不应当作清单为空。

## 接入前还需完成

1. 将数据读取和变更绑定到同一组织、资源和版本。提交前重新检查权限，拒绝过期或过时的决定。客户端不能指定快照、当前时间或事件完整性。
2. 给 use 配置限定目标和返回字段的执行器，禁止调用者自行指定任意命令。grant 还需校验可授予的权限、受益人及审批要求，防止自行提权。当前函数只判断是否具备动作权限。
3. 单独落实不可回写的事件记录、会话撤销、设备清退、历史版本失效验证和外部系统对账。版本号改变本身无法证明旧值已停用。此模块不负责共享加密、密钥分发或审计存储。

合成测试可从仓库根目录运行。

```sh
node --test --test-concurrency=1 test/team-policy.test.mjs
```
