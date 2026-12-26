# 时序 API v1

使用 UTF-8 JSON 向站点的 `/api/plan` 发送 POST。每次携带 `X-Shixu: 1`、`Content-Type: application/json` 和 `X-Shixu-Token: <个人 Token>`。不要放进 URL。私有托管站点还要求平台的服务访问头 `OAI-Sites-Authorization: Bearer <该站点的服务凭据>`，应由受控服务保管，不能随个人 Token 分发。独立部署不需要这个平台头。使用公司网关时允许该接口的 Token 请求到达服务端，在边界删除客户端伪造的身份头。

## 请求

| op | 参数与用途 |
| --- | --- |
| list | 返回当前身份及 groups，每项有 id、name、joined |
| join | group，加入后只读 |
| read | group，返回 revision、me、data、history 和管理员可见的 members |
| poll | group、revision、admin、setup，未变返回 same，变化后返回完整组 |
| report | group，可选 project、owner、from 和 to。返回项目 L2 完工日、L3 工期、各人投入、冲突及负荷。loads 各行按成员 ID、日期、可用人天、已排人天排列。owner 过滤负荷及冲突。查询负荷须同时提供起止日期，最多 366 天 |
| preview | group、ops，对修改结果做 report，不写入。可加 report 的筛选参数 |
| batch | group、revision、ops、action。单组原子提交，最多 500 项，返回新 revision、applied、conflicts |
| save | group、revision、data、action。全量替换业务数据，只适用于有明确授权的恢复或迁移 |
| create | name，新建工作组并成为组管理者，需管理员 |
| grant | group、revision、id（用户 ID）、manager（布尔）、projects（允许编辑的完整项目 ID 数组）。需管理员 |
| tokens | 列出本人的 Token 元数据，需管理员 Token 或登录会话 |
| mint | name、scope（read、write 或 admin）、days（1、7、30 或 90）。网页会话可自行签发，admin 需管理员验证。通过接口签发需管理员 Token。密钥仅返回一次 |
| revoke | id，撤销自己的 Token，需管理员 Token 或登录会话 |

组标识参数为 group。始终显式传入目标组。read 权限可读、查询和预览；write 可加入组并按账号实时授权修改业务；admin 另有管理能力。管理员口令设置、登录及登出属于浏览器会话流程。Token 无法变更登录身份。组管理者方可管理人力池、日历、增删项目。权限不足返回 403，凭据无效 401，版本过期 409，数据错误 400。409 时重读后重算差异，禁止无条件覆盖。

## 数据与变更

read.data 包含 people、calendar 和 projects。所有关联使用组内唯一的字符串 id，新增实体使用新的 UUID。日期为 YYYY-MM-DD。颜色 color 为 0 到 7 的整数。下列为字段约定。

- people[] 含 id、name、role、color、rate、windows。时间段为 {from,to,rate}，闭区间不重叠。可用人力从 0 到 1。
- calendar 为日期到布尔值的映射，true 表示上班，false 休息。没有记录的日期默认双休。替换年度日历需保留其他年份。
- projects[] 含 id、name、from、to、phases、marks、features。阶段 phases 与里程碑 marks 均为 {id,name,date,color} 数组。阶段日期代表起点。
- features[] 是 L2，含 id、name、color、tasks。tasks[] 是 L3，含 id、name、owner、start、days、rate。owner 为单个成员 ID 或空串，start 为日期或空串，days 至少 0.5 人天，rate 是 0.01 至 1 的日投入，两者最多两位小数。未指派时清空日期。计算按工作日推进，1 人月为 21.75 人天。
- ops 是有序数组。set 替换已存在字段或写入日期覆盖。append 在目标数组末尾添加完整对象。remove 移除数组实体或日期覆盖。路径以 data 为根，数组按 id 寻址，不用下标。完整替换 windows 用 set。改挂 L2 在同一批次先 remove 后 append。想撤销时基于最新 revision 提交反向修改。

## 示例

先发 `{"op":"list"}`，再发 `{"op":"read","group":"demo"}`，核对对象与版本。以下例子仅针对未变更的示例组。

```json
{"op":"preview","group":"demo","ops":[{"op":"set","path":["projects","alpha","features","a","tasks","at0","start"],"value":"2027-01-06"},{"op":"set","path":["projects","alpha","features","a","tasks","at0","rate"],"value":0.5}]}
```

如需实际保存，将 op 改为 batch，加入读取的 revision 和 action 变更摘要。超载仅提示，不会阻止写入。冲突中的 tasks 各行是项目 ID、L3 ID 和当日占用。按日期、成员和项目汇总后再向用户说明。
