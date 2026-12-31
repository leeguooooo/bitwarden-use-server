# 团队资源与成员领取

每个个人部署的所有者管理一个团队，组织 ID 等于所有者 ID。团队资源是所有者单独建立的加密副本。邀请成员不会授予个人库权限。与固定样例 `/v1/team/preview` 分开使用。

本版只提供每个资源对指定成员的读取授权。成员凭据由链接持有者使用，不验证使用者的真实身份。不要把“有授权”“已交付密文”和“看过明文”混为一谈。撤权可以阻止后续领取，不能收回之前的副本。

## 所有者操作

沿用部署所有者的 Bearer 会话。仅领取记录和变更记录的分页接口接受查询参数。POST、PUT 和删除分组的 DELETE 接收 JSON 请求体。所有写操作成功返回同一结果。

```json
{
  "ok": true
}
```

| 请求 | 行为 |
| --- | --- |
| GET /v1/team | 返回 orgId、members、groups、resources 和 events。成员含 id、kind、active、expiresAt、sponsorId、wrapped。资源含 id、vaultId、environment、version、memberIds，关联分组时还含 directIds。events 只含最近 100 条。eventCount 是总数，eventThrough 是快照截止序号。事件含 memberId、resourceId、version、at。changeCount 和 changeThrough 是同一时刻的变更总数及其截止序号 |
| GET /v1/team/events | 分页获取成员领取密文的记录 |
| GET /v1/team/changes | 分页获取成员及资源的变更记录 |
| POST /v1/team/members | 新增员工或访客，凭据由客户端生成 |
| DELETE /v1/team/members/{id} | 停用成员并保留记录。其担保的访客也无法继续访问 |
| GET /v1/team/resources/{id} | 取单项资源元数据和 ownerWrapped，供所有者在本机读取或重新分配 |
| POST /v1/team/resources | 添加新资源和整套授权 |
| PUT /v1/team/resources/{id} | 原子替换资源及全部授权，需要旧版本的 If-Match |
| DELETE /v1/team/resources/{id} | 删除资源及所有密文副本，需要旧版本的 If-Match。若资源仍关联分组，先从所有分组移除它。已有领取事件和版本标识仍保留 |
| GET /v1/team/resources/{id}/exposure | 按成员汇总这项资源所有版本的交付和启动情况，资源删除后仍可查询 |
| POST /v1/team/resources/{id}/stop | 泄露应急，一次停掉这项资源的全部访问，需要旧版本的 If-Match |
| POST /v1/team/groups | 新建分组，并更新全部关联资源 |
| PUT /v1/team/groups/{id} | 替换分组和关联，If-Match 指定旧分组版本 |
| DELETE /v1/team/groups/{id} | 删除分组，If-Match 指定旧分组版本，正文只含 updates |

### 成员请求

```json
{
  "id": "06db2a12-2ba6-440f-8076-e4d09806668b",
  "kind": "employee",
  "sponsorId": null,
  "expiresAt": null,
  "wrapped": "<所有者密钥封装的成员标签和独立解密密钥>",
  "tokenHash": "<32 字节摘要的无填充 base64url 编码>"
}
```

- 所有 ID 与版本使用小写 UUID。员工的 sponsorId 固定为 null，expiresAt 可为空。guest 必须指定同组织、未过期且未撤销的 employee 作为担保人，且必须有未来到期时间。时间均为 Unix 毫秒。
- active 表示尚未被直接撤销。实际访问还要检查当前时间和担保人的资格。失效成员可能仍列在资源的 memberIds 中。需重新保存资源才能移除原密文副本，必要时还要在签发系统更换原值。
- 客户端生成随机 32 字节访问令牌，编码为 64 个小写十六进制字符。tokenHash 为该文本 UTF-8 字节的 SHA-256 摘要，使用无填充 base64url，共 43 个字符。服务端只保存摘要。成员读取时提交原令牌，服务端仅用它计算摘要并比对。令牌与解密密钥独立。
- wrapped 使用 `ui/crypto.js` 的类型 2 密文，最多 4096 个字符。每个部署最多 128 个有效成员。已撤销、过期或失去担保的成员不占用名额，历史记录继续保留。已撤销的 ID 和令牌摘要不能再次注册。

### 资源请求

```json
{
  "id": "c178eb1e-7ddb-427d-b0ae-d0165fbebe11",
  "vaultId": "ops",
  "environment": "staging",
  "version": "811b2696-41a2-4c02-b478-a2444c6b46bb",
  "ownerWrapped": "<所有者密钥封装的字段副本>",
  "envelopes": [
    {
      "memberId": "06db2a12-2ba6-440f-8076-e4d09806668b",
      "ciphertext": "<该成员独有的加密副本>"
    }
  ]
}
```

示例中的占位符须替换成真实格式的合成密文。vaultId 和 environment 为 1 至 128 个 ASCII 字符，以字母或数字开头，后续还允许点、下划线和连字符。这两个标识对服务端可见，不能填入敏感内容。

创建后不能原地更改项目或环境。如需跨环境，请新建独立变量并重新选择读者。所有者密文封装把排序后的成员 ID 和项目、环境、版本绑定到同一份记录。每次写入都使用新的版本 UUID。修改或删除时 If-Match 直接填旧 UUID，不加引号。两个更新竞争同一版本时最多一项成功。资源删除后不能在该组织内复用 ID，旧版本也不能再次使用。

ownerWrapped 是最多 90000 个字符的类型 2 密文。成员的 ciphertext 是 12 字节随机 IV、AES-GCM 密文和 16 字节认证标签拼接后的无填充 base64url，二进制总计 29 至 65536 字节。客户端必须把组织、成员、资源、库、环境和版本绑定到认证数据。服务端只验证传输格式，无法验证明文或保证各副本内容相同。

每个部署最多 256 项活动资源。单项最多指定 32 个不同成员。没有组授权时，空数组表示不再对任何成员开放。envelopes 紧凑序列化后不超过 500000 字节，单个资源请求体不超过 524288 字节。接近上限时实际可分配人数会减少。

### 分组与直接授权

同一个成员可以直接获得授权，也可以通过多个组获得授权。删除一个组后，只要还有其他来源，成员仍然能读。成员被撤销、到期或失去有效担保时，读取立即被拒绝，即使已有配置中仍保留该成员的加密副本。

团队概览中的 groups 数组包含每个组的 id、version、wrapped、memberIds 和 resourceIds。wrapped 是所有者加密的组名，最长 4096 个字符。组内最多 32 个不同成员、32 项不同资源。上传的成员均须处于有效状态。不支持嵌套分组。

关联任一组的资源在概览和单项查询中都会返回 directIds，表示直接授权的成员。memberIds 继续表示资源现有加密副本的全部收件人。两者都可能包含后来失效的成员。解除最后一个组关联后省略 directIds，恢复原有资源格式。

创建或更新分组时，一次提交组定义与所有受影响的资源。示例将原本只有所有者可读的一项资源分配给一个组。

```json
{
  "id": "f27d5f6c-aefe-4442-99c7-b6dab6ad3017",
  "version": "8b81a373-5705-47b7-8214-35650a903812",
  "wrapped": "<按新组版本封装的组名>",
  "memberIds": [
    "06db2a12-2ba6-440f-8076-e4d09806668b"
  ],
  "resourceIds": [
    "c178eb1e-7ddb-427d-b0ae-d0165fbebe11"
  ],
  "updates": [
    {
      "previousVersion": "811b2696-41a2-4c02-b478-a2444c6b46bb",
      "directIds": [],
      "resource": {
        "id": "c178eb1e-7ddb-427d-b0ae-d0165fbebe11",
        "vaultId": "ops",
        "environment": "staging",
        "version": "cd214030-fb57-4edd-849e-58e0e3c3fa16",
        "ownerWrapped": "<重新封装的所有者副本>",
        "envelopes": [
          {
            "memberId": "06db2a12-2ba6-440f-8076-e4d09806668b",
            "ciphertext": "<成员副本>"
          }
        ]
      }
    }
  ]
}
```

- updates 必须恰好覆盖旧关联资源和新关联资源的并集，每项只出现一次。即使仅修改组名，也要重新封装全部关联资源。删除分组时正文只含 updates，每个旧关联资源仍须提供新版本。组请求总上限为 8 MiB。
- 每个 updates 条目都带上该资源的旧版本和直接授权名单。分组操作须保留所有有效直接读者，并剔除失效成员。不能借分组操作增删其他直接授权。资源密文的收件人必须等于所有相关组与直接名单的去重并集，排除失效成员。最终每项仍限 32 个收件人。
- 单独 PUT 关联分组的资源时，直接在资源正文顶层增加 directIds，可以修改直接读者。仍需提供全部有效收件人的新版密文。遗漏 directIds、误删继承授权、删除仍被引用的资源都会返回 409。发生冲突后重新读取组和资源，核对权限再重做。
- 组 ID 和每次写入的版本 UUID 都须全新，更新时沿用组 ID。删除不会释放旧组 ID 或版本。每次组变更和资源替换在一次数据库事务中提交。授权变更记录按资源版本保存，不额外记录只涉及空组的操作。
- 灾难恢复时一并保留 team_groups、team_group_versions、team_resource_direct。最后一张表依赖 team_resources。team_group_guard 是只用于断言失败的空表，无业务数据。注销账户时所有组和直接授权映射一起清除。

### 泄露应急

`POST /v1/team/resources/{id}/stop` 的正文只含 resource 和 groups。

```json
{
  "resource": {
    "id": "c178eb1e-7ddb-427d-b0ae-d0165fbebe11",
    "vaultId": "ops",
    "environment": "staging",
    "version": "5b0b3c0e-6f0c-4b8e-9d53-0f6f0a3f5c11",
    "ownerWrapped": "<按新版本重新封装的所有者副本>",
    "envelopes": []
  },
  "groups": [
    {
      "id": "f27d5f6c-aefe-4442-99c7-b6dab6ad3017",
      "previousVersion": "8b81a373-5705-47b7-8214-35650a903812",
      "version": "2f0a7c55-0d0e-4a55-8a0c-6b1f1f2f9d20",
      "wrapped": "<按移除该资源后的组重新封装的组名>"
    }
  ]
}
```

- envelopes 必须为空。groups 必须恰好列出当前关联这项资源的全部分组及其旧版本，没有关联时传空数组。遗漏、多列或版本过期返回 409，格式不符返回 422，正文字段不全返回 400。
- 服务端自行从各组的 resourceIds 中移除这项资源。与普通分组操作不同，组内其他资源不需要重新封装，版本和读者都不变。
- 同一事务内撤销该资源所有版本的定时授权并清除密文，取消 ready 和 requested 状态的任务。已领取的任务和定时执行在 start 时因版本变化被拒绝。已经启动的执行仍可提交回执。
- 变更日志记为一条 update，removed 列出失去授权的成员。没有单独的应急类型。

`GET /v1/team/resources/{id}/exposure` 返回 orgId、id、complete 和 rows。complete 为 false 表示迁移前的历史缺失。从未存在的 ID 返回 404。

| rows 字段 | 含义 |
| --- | --- |
| memberId | 成员或机器授权所属成员 |
| grants | 变更日志中获得读取授权的次数 |
| deliveries、lastDeliveryAt | 向成员链接交付密文的次数和最近时间 |
| machineStarts、lastMachineAt | 定时授权获准取得密文的次数和最近时间 |
| taskStarts、lastTaskAt | 一次性任务启动次数和最近时间。已接手但缺少启动记录的任务也计入，明确未启动的不计 |
| unfinished | 上述启动中没有收到结果的次数 |

次数为零时，对应时间为 null。

## 成员操作

请求头使用 `Authorization: Team <访问令牌>`。这两个接口都不接收查询参数或请求体。成员接口只接受成员凭据，不能使用个人会话代替。请勿将访问令牌放进 URL 查询参数或日志。

| 请求 | 成功结果 |
| --- | --- |
| GET /v1/member | orgId、memberId 和 resources，数组只列有权读取的资源的 id、vaultId、environment、version |
| POST /v1/member/resources/{id} | id、version、vaultId、environment、ciphertext。必须在 If-Match 中指定列表返回的 version，只返回本人的一份密文。缺失返回 428，选中后已更新返回 409，不交付新值 |

服务端以实际成员、担保关系和现有授权生成最小策略输入，不接收客户端策略快照。领取时在同一条 SQL 中再次校验令牌、成员、担保人、到期、资源版本及授权，写入审计记录后返回密文。若资源在本次检查期间换版，请重新获取列表。客户端也须在解密前核对返回的版本与所选版本一致。

事件记录的是服务端已处理领取，即使响应中途丢失或客户端解密失败也可能留下记录。领取记录不包含所有者查看、列表浏览或外部私下复制。删除资源后保留事件，删除部署账户时通过外键级联清除所有团队表中的对应数据。领取记录、变更记录和版本登记随使用累积，没有自动清理，部署前要评估数据库配额和留存要求。

## 错误与验证

会话或成员失效返回 401，未授权的资源和不存在的资源对成员统一返回 404。缺失更新或删除的版本条件返回 428，版本冲突、重复登记、额度不足和不再有效的授权目标返回 409。多余字段、无效格式和过大请求会被拒绝。审计写入失败时不返回密文。

先执行当前 `worker/schema.sql`，保留外键级联。本机纯路由单测用内存 SQLite 与合成凭据，未连接真实环境。

```sh
node --test --test-concurrency=1 test/teams.test.mjs
node --test --test-concurrency=1 test/team-changes.test.mjs
node --test --test-concurrency=1 test/team-groups.test.mjs
```

## 分页核对领取记录

所有者使用 `GET /v1/team/events`，结果按事件序号递增。只记录服务端已交付的密文，不记录变量内容、令牌或成员链接。请求可带以下非负整数参数，时间使用 Unix 毫秒。

- `after` 排除已处理的序号，默认从 0 开始。首次响应给出本轮的上界 `through`。
- `from` 和 `until` 按时间过滤，包含起点、不包含终点。
- 每页最多 100 条。若 `next` 非空，下一页传 `after=next` 并保留原来的 `through` 与时间条件。所有页都处理完再保存 `through`，下次只传 `after`，以便取得期间新增的事件。不同组织不能混用进度。

CLI 用 `keytomo team events` 获取第一页。假设服务返回的 next 为 100，through 为 205，下一次运行 `keytomo team events 100 205`。按组织 ID 和事件序号去重。该接口没有自动清理历史数据。

## 分页核对变更记录

所有者使用 `GET /v1/team/changes`。仅凭分配记录无法判断成员是否领取过密文。离职复查时，分别读取变更和领取记录，以资源 ID、版本和成员 ID 核对。即使资源已删除，仍能看到跟踪开始后的历史分配。

| kind | 含义 | granted 和 removed |
| --- | --- | --- |
| invite | 创建成员 | 两者为空，仅 memberId 有值 |
| revoke | 显式撤销成员 | 两者为空，仅 memberId 有值 |
| create | 创建资源 | granted 列出初始读者 |
| update | 更新资源 | granted 和 removed 分别列出新增与移除的读者。单纯换值或重新排序也会留下版本记录，两者均为空 |
| delete | 删除资源 | removed 列出删除前的读者，version 为被删版本 |
| baseline | 旧库迁移时首次观察到的成员或仍存在的资源 | 成员只记 memberId，资源的 granted 表示当时配置的读者 |

成员事件的 resourceId 和 version 为 null。资源事件的 memberId 为 null。读者数组只记录成员 UUID，未使用的数组为空。变更记录不含令牌、摘要、名称、环境标识、变量内容或密文。

示例响应

```json
{
  "orgId": "5075aa8c-3732-45c5-84f2-f1041fd93543",
  "through": 3,
  "next": null,
  "data": [
    {
      "seq": 3,
      "at": 1790000000000,
      "kind": "update",
      "memberId": null,
      "resourceId": "c178eb1e-7ddb-427d-b0ae-d0165fbebe11",
      "version": "811b2696-41a2-4c02-b478-a2444c6b46bb",
      "granted": [],
      "removed": [
        "06db2a12-2ba6-440f-8076-e4d09806668b"
      ]
    }
  ]
}
```

分页参数和时间过滤与领取接口相同。两条记录流的序号互相独立。需要一致快照时，先读取团队概览。领取接口传 `through=eventThrough`，变更接口传 `through=changeThrough`。从两边各自的 next 继续，不要共用游标。总数为零时，相应截止序号也为零。

变更写入和原操作使用同一条数据库语句。变更记录失败会回滚该操作。成员到期、担保人失效会影响实时权限，但不会伪造显式撤销记录，读者名单仍然反映当时配置的授权。注销部署账户时清除两类记录。

旧库应用 `worker/schema.sql` 后，baseline 的 at 是迁移观察时间。不能据此判断最初邀请、撤销或授权时间，也无法还原迁移前已经移除的读者或已删除资源的授权。重复应用迁移不会重记已有记录。

## 一次性任务

仅开发分支和合成数据。参阅[用户流程](team-tasks.md)。成员令牌只能查本人任务和发起申请。所有者会话只能在本机审批流程中使用。客户端不应把会话交给帮助程序。服务器只处理任务元数据。

| 操作 | 方法和路径 | 身份 | 约束 |
|---|---|---|---|
| 发放 | POST /v1/team/tasks | 所有者 | 绑定成员、资源 ID 和版本。操作名由所有者指定。 |
| 管理 | GET /v1/team/tasks | 所有者 | 正在处理的任务排在前面，最多 200 条。 |
| 查看申请 | GET /v1/member/tasks | 成员 | 只返回该成员的任务，不含密文。 |
| 申请 | POST /v1/member/tasks/{id}/request | 成员 | 空请求体，只允许一次。 |
| 取消 | POST /v1/team/tasks/{id}/cancel | 所有者 | 空请求体，只在接手前允许。 |
| 接手 | POST /v1/team/tasks/{id}/claim | 所有者 | 本地核准后生成随机 attemptId，必须同时传入 `protocol` 字段，值为 `start-v1`。缺失时返回 428，竞争时只有一个请求成功。 |
| 启动授权 | POST /v1/team/tasks/{id}/start | 所有者 | 接手后 20 秒内使用同一 attemptId，再次核对权限、资源和时限。仅成功一次。 |
| 报告 | POST /v1/team/tasks/{id}/finish | 所有者 | 接手后 60 秒内提交 attemptId 和 state，成功状态必须有启动授权。 |
| 离职核对 | GET /v1/team/tasks/review/{memberId} | 所有者 | 汇总本人和担保访客各自的全部任务，附活动任务 ID。 |

按任务 ID 写入时必须带 `If-Match`，值是获准的资源版本。所有 ID 使用小写 UUID。所有请求都不得通过查询字符串传参。以下是发放任务的示例请求，提交时把到期时间换成未来 1 到 60 分钟的 Unix 毫秒值。

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "memberId": "00000000-0000-4000-8000-000000000002",
  "resourceId": "00000000-0000-4000-8000-000000000003",
  "version": "00000000-0000-4000-8000-000000000004",
  "action": "check-status",
  "expiresAt": 1800000000000
}
```

写入成功的响应只确认该步生效。

```json
{
  "ok": true
}
```

任务状态按 ready、requested、claimed、succeeded 或 failed 展示。已接手但明确未运行时显示 stopped。接手前可变为 canceled、expired 或 invalid。超过 60 秒没有完成回执时显示 unknown。收到不确定的写入结果要重新核对，不能重放命令。允许启动次数统计服务端许可，无法凭此证明进程已启动或目标系统已完成操作。授权任务不会向成员发放读取凭据，也不会凭空添加变量密文交付记录。

### 离职复核返回值

用部署所有者的会话请求 `GET /v1/team/tasks/review/00000000-0000-4000-8000-000000000002`，不带请求体。下例中的成员发起过两次申请，一次获得启动许可，一次仍在等待。具有担保关系时，rows 还包含各访客的独立记录。

```json
{
  "orgId": "00000000-0000-4000-8000-000000000005",
  "memberId": "00000000-0000-4000-8000-000000000002",
  "rows": [
    {
      "memberId": "00000000-0000-4000-8000-000000000002",
      "granted": 2,
      "requested": 2,
      "dispatched": 1,
      "uncertain": 0,
      "lastDispatchAt": 1799999000000,
      "active": [
        {
          "id": "00000000-0000-4000-8000-000000000001",
          "action": "check-status",
          "state": "requested",
          "resourceId": "00000000-0000-4000-8000-000000000003",
          "expiresAt": 1800000000000,
          "dispatchAt": null
        }
      ]
    }
  ]
}
```

`granted`、`requested` 和 `dispatched` 是累积计数，一项任务可能同时计入三者。没有启动许可时 `lastDispatchAt` 为 null。`uncertain` 统计已接手但超过确认期限仍无回执的任务，需核对实际执行情况。`active` 只包含可申请、等待批准或已接手的任务。查看原始服务上的实际访问记录时，应另行核实身份。


### 追查历史结果未知的任务

`GET /v1/team/tasks/review/{memberId}/unknown` 按任务 ID 升序返回本人和担保访客的未知结果，单页最多 100 条。响应包含 orgId、memberId、data 和 next。next 不为空时，把它附在路径末尾作为下一页游标。data 中每行包含任务 ID、成员、资源、环境、版本、操作、接手时间和启动许可时间。页面总数或人员范围与复核摘要不符时客户端提示无法核对，不把不完整历史当作零次操作。没有启动许可记录也不等于操作一定未发生，旧版执行器的行为需要另行核对。

## 定时授权（开发预览）

[三语使用指南](team-machines.md)说明如何在可信测试主机上签发、换发和撤销。所有者使用现有登录会话操作以下接口。

| 方法和路径 | 约束与结果 |
|---|---|
| GET /v1/team/machines | 返回 orgId 和 grants，最多 200 条，优先活跃、运行中、结果未知的授权。列表不含令牌或密文。 |
| POST /v1/team/machines | 精确字段为 id、memberId、resourceId、version、action、expiresAt、limit、tokenHash、envelope、previousId。限 1 至 100 次，最长 30 天。首次签发 previousId 为 null，换发时传入原 ID，写入与撤销前一份授权在同一事务完成。 |
| GET /v1/team/machines/{id}/runs | 返回 orgId、id、runs，最多 100 次。claimedAt 记录扣次，startedAt 记录允许取得密文，finishedAt 记录回执。时间为 Unix 毫秒。 |
| POST /v1/team/machines/{id}/revoke | 空请求体，If-Match 为绑定的资源版本。撤销清除授权密文，保留历史。 |
| GET /v1/team/machines/review/{memberId} | 包含本人及担保访客的历史授权。remaining 含本页，data 最多 100 条。用本页末项 ID 追加到路径继续查询。used 为扣次，released 为可能交付给机器的次数，uncertain 为结果未知次数。分页期间记录可能变化，撤权后重新核对。 |

机器使用 POST /v1/machine/{id}/{operation}，不发送浏览器 Origin 或用户会话。Authorization 使用 Machine 方案和 64 位小写十六进制随机令牌。If-Match 为资源版本，Content-Type 为 application/json。每种操作独立按 IP 限流。以下为合成数据。

**claim 请求**（首次预留即扣次，同时只允许一条未结束的记录）

```json
{
  "runId": "87e229c6-5c5c-46b1-a71f-93ebaa999cea"
}
```

**claim 响应**

```json
{
  "ok": true
}
```

**start 请求**（20 秒内，重新检查权限、资源和有效期）

```json
{
  "runId": "87e229c6-5c5c-46b1-a71f-93ebaa999cea"
}
```

**start 响应**（envelope 仅示意，真实值为本机加密的字段集合）

```json
{
  "runId": "87e229c6-5c5c-46b1-a71f-93ebaa999cea",
  "envelope": "<base64url>"
}
```

**finish 请求**（自领取起 60 秒内，state 可为 succeeded、failed 或 stopped，后者表示未启动本机程序）

```json
{
  "runId": "87e229c6-5c5c-46b1-a71f-93ebaa999cea",
  "state": "succeeded"
}
```

**finish 响应**

```json
{
  "ok": true
}
```

授权撤销后仍可在原时限内提交已领取任务的回执。超过时限未收到回执时记录为 unknown，禁止再次领取。遇到传输中断请查目标程序和执行历史，禁止自动重放或手工移除本机 pending 标记。回执由机器报告，无法证明程序对外部系统造成了哪些影响。
