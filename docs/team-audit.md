# 团队权限只读演示

部署所有者可以用一组虚构成员预览权限和离职清单。默认关闭。绑定值严格等于 `KEYTOMO_TEAM_PREVIEW=demo` 才会启用。绑定只负责选择内置样例，不接受外部数据或 JSON 配置。开启演示不改变个人密码库的权限。

登录测试库后运行 `keytomo team-preview`。该命令只请求演示数据，不读取个人条目。标准输出为含 synthetic 标记的 JSON，标准错误显示当前语言的演示提示。

## 路由接入

从 `worker/team-audit.js` 导入 `teamAuditRoute`。在主路由验证当前部署的所有者、建立绑定该会话的 `db.read` 后，直接返回子函数结果。不要把该函数放进写入通知逻辑。

```js
if (p === '/v1/team/preview') return teamAuditRoute(db, req, env)
```

使用标准所有者 Bearer 会话发送 `GET /v1/team/preview`。不要传查询参数、请求体、团队数据或任何业务凭据。客户端不需要提交成员 ID。会话身份由主路由验证，子函数只用 `db.read('SELECT 1 AS verified').first()` 再确认一次。必须使用主路由绑定了会话有效期、所有者 ID 和安全戳的读取函数，不能传普通 SQL 执行器。

结果沿用主路由的 JSON 封装和 `Cache-Control: no-store`。登录失效返回 401。认证后未启用样例返回 404，错误方法返回 405，查询串或请求体返回 400。主路由另行处理 OPTIONS 预检。

## 如何读结果

| 字段 | 含义 |
| --- | --- |
| preview、synthetic | 都为 true，客户端应持续显示虚构数据标识 |
| orgId、asOf | 样例组织 demo 和固定演练时间，时间单位为 Unix 毫秒。实际会话仍使用服务器当前时间 |
| resources | 每项含 id、vaultId、environment、version |
| members | 每项含 id、kind、active、expiresAt、sponsorId、access、departure |
| members[].access | 资源与四种动作的组合，每项含 resourceId、action、allowed、reason |
| members[].departure | 按成员分开的 tasks、evidence、permissions、added，详见[团队权限与离职复查](team-policy.md) |

样例中 alex 通过组获得测试环境读取权，个人拒绝规则使其不能读取 beta。新发现的创建记录表明 alex 曾创建 beta 的当前版本，所以离职复查仍增加一项轮换建议。guest 对生产环境 alpha 只有使用权，其使用记录不会触发明文轮换建议。样例的历史记录不完整，两个人的清单都会提醒核查历史。

每次调用重新计算建议，不会撤销会话、写入规则、更换密钥或访问外部系统。请勿将预览结果作为真实业务的授权依据。

## 单测

```sh
node --test --test-concurrency=1 test/team-audit.test.mjs
```

单测模拟会话读取，验证子函数的拒绝行为和结果。接入主路由后还需单独验证未登录、已登录、会话撤销、关闭开关和缓存头。
