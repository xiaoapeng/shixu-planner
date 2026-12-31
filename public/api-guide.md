# 时序 API v1

使用 UTF-8 JSON 向站点的 `/api/plan` 发送 POST。每次携带 `X-Shixu: 1`、`Content-Type: application/json` 和 `X-Shixu-Token: <个人 Token>`。不要放进 URL。私有托管站点还要求平台的服务访问头 `OAI-Sites-Authorization: Bearer <该站点的服务凭据>`，应由受控服务保管，不能随个人 Token 分发。独立部署不需要这个平台头。使用公司网关时允许该接口的 Token 请求到达服务端，在边界删除客户端伪造的身份头。

## 个人任务与凭据边界

账号绑定、本人执行反馈和验收使用网页登录身份。个人 Token 不返回 work，不可调用 bind、progress 或 accept。可选参数 work 不能用于写入反馈。请保留已存在的项目、人员和执行项编号，改派或删除会清除关联的本人反馈，撤销计划也不能恢复。整组备份覆盖应使用网页中的恢复入口。账号关联与执行反馈会推进组版本，遇到 409 请重读。

独立版普通成员通过头像中的「AI 接入与个人 Token」管理本人令牌。默认只读，组内读写上限随账号实际授权更新。下表是各部署方式的操作全集。独立版成员 Token 仅列出已加入组，不能自行 join，不能管理账号、权限或令牌。成员改密或管理员重置成员密码时，该成员全部令牌立即失效。独立版 HTTPS 入口只接受普通成员的 X-Shixu-Token 请求，不能混用 Cookie 或 Authorization。管理员账号的令牌仅在本机入口使用。

## 请求

| op | 参数与用途 |
| --- | --- |
| list | 返回当前身份及 groups，每项有 id、name、joined |
| join | group，加入后只读 |
| read | group，返回 revision、me、data、history 和管理员可见的 members |
| poll | group、revision、admin、setup，可选 viewer（上次读取的 me.id，仅供缓存比较）。身份和版本未变返回 same，变化后重新按当前身份读取 |
| report | group，可选 project、owner、from 和 to。返回汇总节点完工日、任务工期、各人投入、冲突及负荷。loads 各行按成员 ID、日期、可用人日、已排人日排列。owner 过滤负荷及冲突。查询负荷须同时提供起止日期，最多 366 天 |
| versions | group。按组版本倒序返回 versions（每项含 revision、by、at、reason）和 firstBaselines（按节点 ID 索引首次明确设定的基线日期）。可选 limit（整数 2–200）时另返回 hasMore，下一页传 beforeRevision 为上一页末条版本号（不含）。历史手动填写日期涵盖全部留存版本，仅供追溯 |
| version | group、revision，返回该版本的 data，含当时的人力与日历。可选 project 指定项目编号，此时 projects 仅含该项目，calendar 保留，people 为空数组。响应另含顶层 projectOwners 数组，只列该项目的执行项和公共投入在快照中引用的成员编号 id 与当时的姓名 name。无此快照或版本中无该项目返回 404 |
| snapshot | group、revision、reason，按当前正式计划保存评审快照并返回新状态，不能同时传入 data 或 ops |
| preview | group、ops、planning，按最终计划做权限检查与 report，不写入。可带 revision 检查版本和 report 的筛选参数。协调试排另用完整方案预演，见下文 |
| publish | group、revision、reason、data、planning、featureTree，按原版本一次性发布协调试排，返回新状态 |
| batch | group、revision、ops、action、planning。单组原子提交，最多 500 项，返回新 revision、applied、conflicts |
| save | group、revision、data、action、featureTree、planning，可选 viewer（上次读取的 me.id）。如提供 viewer，须与当前登录账号一致，否则返回 409。服务端仍按实际登录身份鉴权。全量替换业务数据，只适用于有明确授权的恢复或迁移。若上次写入移除了项目，原操作人仍有组管理权时，可在当前版本提交完整原计划及 `restoreDeleted: true`，恢复服务端记录的原授权。普通导入不恢复授权 |
| create | name，新建工作组并成为组管理者，需管理员 |
| grant | group、revision、id（用户 ID）、manager（布尔）、projects（本组允许编辑的完整项目 ID 数组，不能重复）。需管理员。两项权限至少传一项，省略项保留原值。传空数组可清空项目授权。至少保留一位组管理者 |
| tokens | 列出本人的 Token 元数据，需管理员 Token 或登录会话 |
| mint | name、scope（read、write 或 admin）、days（1、7、30 或 90）。网页会话可自行签发，admin 需管理员验证。通过接口签发需管理员 Token。密钥仅返回一次 |
| revoke | id，撤销自己的 Token，需管理员 Token 或登录会话 |

组标识参数为 group。始终显式传入目标组。read 权限可读、查询和预览；write 可加入组并按账号实时授权修改业务；admin 另有管理能力。管理员口令设置、登录及登出属于浏览器会话流程。Token 无法变更登录身份。组管理者方可管理人力池、日历、增删项目。权限不足返回 403，凭据无效 401，版本过期 409，数据错误 400。409 时重读后重算差异，禁止无条件覆盖。

## 多层特性兼容

先发 read，确认响应顶层 `featureTree: true` 后再使用树字段。若缺少此标记，请升级服务端。旧服务端可能丢弃未识别字段。支持多层结构的客户端全量 save 时需在请求顶层带 `featureTree: true`，包括恢复组数据和撤销删除。本组已使用树字段时，未声明支持的全量保存会返回 409。旧版双层计划仍可照常读写。preview 和 batch 在服务端已有数据上执行，优先用小范围修改保留其他节点。

若计划已有节点描述、历史手动填写日期、实际完成或逐日投入，缺少 `featureTree: true` 和 `planning: true` 两项能力声明的旧客户端整组覆盖、按项目或节点替换和移除会收到 409。仍可按字段预演和提交兼容的操作。

## 快照、试排与发布

先确认 read 返回 `dualDelivery: true`，支持双阶段交付的 preview、batch、save、publish 必须携带此标记。旧客户端对已有双阶段或复盘数据的覆盖返回 409。不要重用已删除的编号，历史成本按编号追踪。

- 普通工作可选 `delivery`，包含 `repair` 预留人日、`testDays` 1–365 天、`unit` work 或 calendar、`strategy` parallel、after 或 custom。custom 需要合计等于 repair 的逐工作日 `delivery.profile`。总量 days 已含修复，task.profile 只分配开发。开发至少 0.01 人日。
- `delivery.actual` 为实际准出，`actual` 为实际交付。report 附预计准出 release、准出偏差 releaseDelta 和正修复投入 repairSlots。前置项 FS、FF 可加 `gate: "release"`，默认依赖完整交付。
- 项目可选 `dualDefault` 和 `review`。review.original 与 review.baseline 引用本组立项和批准快照版本，首次确认锁定 original，批准版本不得早于立项。默认使用批准版本，缺少时沿用立项。review.actual 为项目实际交付日。
- read 顶层可选 `baselines[项目编号]`，含 original 和可选 approved，同一版本只返回 original。各版本含 revision、to（项目结束日）、calendar 及按特性编号索引的 nodes。节点含 due（交付）、release（准出）、source（原编号）、relation（same、inherited、split、merged、added）。日期缺失为空串。仅使用与 review 引用一致的版本。不要把派生数据写入 data。
- `read.data` 中的 baseline 和 delivery.releaseBaseline 只保留旧版手动填写值。不要新增、修改或删除这些历史日期。lineage 是从新到旧排列的工作编号，和 splitFrom、mergedFrom 一起跟踪拆分、继承和合并来源。普通编辑须原样保留这些系统字段。新增执行项和公共投入须使用全新编号，避免继承已移出工作的台账与基线。保留执行状态和释放标记。个人反馈、流转、投入台账及核对操作仅限登录网页身份，Token 不提供这些操作。

先确认 read 返回 `resources: true`。支持新版人力的客户端在 preview、batch、save、publish 顶层带 `resources: true`。旧客户端首次写入新版字段返回 400，覆盖已有新版计划返回 409。不要用 report 替代 read.data 写回，报表含派生字段。

项目阶段前置需先确认 read 返回 `phaseDependencies: true`。支持的客户端在 preview、batch、save、publish 顶层传 `phaseDependencies: true`，并保留 planning、dependencyTree 等声明。未声明时新建阶段前置返回 400，计划已有阶段前置时返回 409。阶段和特性共用组内唯一编号。例 `{"id":"alphas0","type":"SS","lag":0}` 表示从该阶段起点起允许开工。阶段结束为下一阶段起点前一天或项目结束日。阶段作为前置时支持四种类型，不能设置 gate。

设置阶段截止前确认 read 返回 `phaseDeadlines: true`。预演和提交均需在顶层传 `phaseDeadlines: true`，旧客户端新增阶段截止返回 400，已有截止时缺少声明的计划写入返回 409。执行项、汇总节点和根执行项可用 `"phaseDeadline":{"id":"alphas0","advance":1}`，表示在对应阶段结束前 1 个工作日完成交付。`advance` 必须为 0–365 的整数，0 表示含阶段结束当天。可与同一阶段的 SS 等前置并存，向下继承并取最早日期。阶段属于同一工作组，删除前先解除引用。若本级及继承的固定阶段条件使最早开工或最早完成晚于最晚交付，新增或改变该无效范围的批量预演、批量提交和整组保存返回 400，版本不变。自动试排不接受超期结果。手动调整应在提交前核对各受影响项目的完整交付日及超期风险，取得确认。

先确认 read 返回 `dependencyTree: true`。识别层级、跨项目和类型依赖的客户端在 preview、batch、save、publish 顶层也携带 `dependencyTree: true`。缺少声明时，新建高级关系返回 400，覆盖已有高级关系的请求返回 409。旧记录无需改写。

使用沉浸排期前确认 read 顶层返回 `studio: true`，在 preview、batch、save 和 publish 的请求顶层也传 `studio: true`。未声明时，新建布局返回 400。已有布局时，提交完整计划或直接覆盖、删除原布局返回 409。旧客户端仍可用 ops 修改普通任务字段。

先检查 read 顶层的 `planning: true`，再使用冻结、锁定、依赖、技能与协调发布。支持这些字段的客户端请在 preview、batch、save 和 publish 的请求顶层带 `planning: true`。组内已经使用新字段时，未声明支持的预演、批量提交和全量保存返回 409，防止覆盖旧客户端无法识别的信息。

- 新组从初始计划开始留存。旧库从升级时的正式版本开始留存，此前的承诺无法推测。save、batch、publish 和 snapshot 每次成功写入都会递增组版本并记录快照。单纯授权和加入只增加组版本，所以快照编号可以不连续。at 是毫秒时间戳，by 为服务端记录的操作者，reason 来自评审或发布原因、普通调整的 action。不要在原因或业务数据中填写凭据。
- 组内只读成员也可用 versions 和 version，历史中仅提供计划与操作摘要。firstBaselines 按节点编号记录各版中第一次明确填写的日期，汇总节点不从下级倒推。当前承诺见 read.baselines，查询某次调整前后的计划分别用 version。新建节点请始终用新编号。
- snapshot 要求组管理权或至少一个当前项目的编辑权。publish 要求每个改动项目的编辑权。两者的 reason 去掉首尾空白后须为 1–100 字。只读 Token 不能提交，允许在其账号实际拥有的编辑范围内预演。
- 手动调整用 ops 预演并按同一版本 batch。协调试排请复制 read.data，仅调整已排期执行项的 profile。先发 preview，参数为 group、原 revision、完整 data、`dualDelivery: true`、`resources: true`、`dependencyTree: true`、`phaseDependencies: true`、`phaseDeadlines: true`、`studio: true`、`planning: true` 和 `featureTree: true`，不带 ops。对比 report 与 preview 的交期、基线和剩余冲突。经用户选定后，将 op 改为 publish 并补充 reason，沿用原版本和同一份 data。遇到 409 须重新读取、预演和确认。
- 完整方案的预演与发布都会保护北京时间今天以前的投入、冻结期内的投入、固定投入、锁定及已完成项，拒绝无实际变化、新增或加重前置冲突、人日超载或修改其他字段的方案。预演不增加版本，不留快照。既有超载仍须人工核对。跨成员顺延须逐项确认并在同一批 profile 中体现，服务端不自动扩大修改范围。

## 数据与变更

read.data 包含 people、calendar 和 projects。所有关联使用组内唯一的字符串 id，新增实体使用新的 UUID。日期为 YYYY-MM-DD。颜色 color 为 0 到 7 的整数。下列为字段约定。

- people[] 含 id、name、role、color、rate、windows。时间段为 {from,to,rate}，闭区间不重叠。可用人力从 0 到 1。
- 成员和叶子任务均可选 skills 数组，成员表示掌握的技能，任务表示要求。每项为 `{"name":"后端","level":4}`，名称去掉首尾空白后 1–30 字，同一列表内不区分大小写去重，level 为 1–5 的整数，最多 20 项。设置时请整体替换数组。
- calendar 为日期到布尔值的映射，true 表示上班，false 休息。没有记录的日期默认双休。替换年度日历需保留其他年份。
- projects[] 含 id、name、from、to、phases、marks、features，可选 rootTasks。阶段 phases 与里程碑 marks 均为 {id,name,date,color} 数组。阶段日期代表起点。
- 项目可选 `studio`，例如 `{"order":["a","b","c"],"batches":[["a","b"]],"fixed":[{"id":"c","from":"2027-01-04","to":"2027-01-10","rate":0.1}]}`。用 set 整体写入 `["projects","项目编号","studio"]`。order 按优先级从高到低列出本项目所有执行项 ID，每项仅出现一次，前置项须在后继项之前。此顺序独立于特性树同级顺序。batches 和 fixed 依照 order 排列，成员互不重复。每批至少一项，须为连续、同一负责人的普通任务，且同批均已排期或均未排期。
- fixed 记录独立于批次的固定投入。需指派负责人，省略 mode、delivery、profile，任务 start 等于 from，rate 等于固定日投入（0.01–1 人日，最多两位小数），days 等于闭区间内工作日数乘以 rate。示例默认双休时 c 为 0.5 人日。仍由任务计入负荷。日历变化时按原区间重算工作量，区间内无工作日、违反锁定或冻结时整次回滚。协调试排和联动顺延不能挪动固定投入。普通编辑删除或改派任务时，服务端同步清理引用并按连续性拆批。单独改动固定任务导致排期与记录不符时，取消该固定标记。提交后重新 read 核对布局。
- 项目的 freezeUntil 为可选冻结截止日期，含当天。执行项的 locked 为可选布尔值。锁定后禁止改动负责人、开始日、工作量、投入、排期日历结果或删除任务。冻结期内不得增减执行项的逐日投入或更换该投入的负责人。手动调整、全量导入和日历改动也按原有保护检查。要更改受保护的工作，先单独保存解锁或调整冻结期，再按新版本操作。
- 执行项与汇总均可设置 milestoneId 指向本项目 marks。predecessors 为前置项数组，例如 `[{"id":"at0","type":"FS","lag":1}]`。id 指向组内任意项目的执行项、汇总或阶段，禁止重复、自指、祖孙互指和循环。汇总约束传给所有下级执行项。作为前置时使用全部后代最早开始日（普通任务取首次正投入）和最晚交付日，排期不完整时不推断。FS（默认）在前项完成后的下一工作日开始，SS、FF、SF 分别将开工限制在前项开工当日及以后、完成限制在前项完成或开工当日及以后。lag 为 0–365 个额外工作日的整数。删除被引用项时须同步调整引用。
- features[] 平铺保存所有汇总节点，每项包括 id、name、color、tasks。可选 parentId 指向同一项目的汇总节点，省略或空串表示挂在项目下。禁止循环、孤立引用和跨项目引用。项目下最多 32 层，含任务。汇总节点可设 owner（本组人力池成员 ID 或空串），负责人不产生额外投入。
- 每个汇总节点的 tasks[] 只含直属叶子任务。直接挂在项目下的任务写入 rootTasks[]。任务包括 id、name、owner、start、days、rate。owner 为单个成员 ID 或空串，start 为日期或空串，普通工作省略 mode，days 为 0.01 至 3000 人日，rate 是 0.01 至 1 的默认日投入，两者最多两位小数。可以先排期后指派。只清空 owner 时保留日期和 profile。可选 role 为 1–30 字的所需角色。1 人月为 21.75 人日。
- 特殊模式固定 days=0，保留合法 rate，不传 profile。mode=event 为自然日事件。mode=wait 必须设置 waitDays（1–3600 整数，含首日）及 waitUnit（work 工作日或 calendar 自然日），其他模式禁止这两个字段。mode=unknown 为待估算，start 为空且不传 actual。事件与等待参与依赖，span 按所选单位计算，workdays 为 0。待估算不推断交期。
- 项目可选 overheads 数组（最多 500 项），每项含唯一 id、name、owner（成员 ID 或空串）、可选 role、scope 和 mode。scope 为 project、phase（须有 phaseId）或 custom（须有 from 和 to，含首尾）。mode=rate 只填 rate（0.01–1），mode=fixed 只填 days（0.01–3000，须有工作日），mode=phases 只填 rates（阶段 ID 到 0–1 的比例，至少一项正值，scope 必须是 project）。未指定阶段按 0% 计。更换模式时同批移除无关字段。公共投入不能参与特性依赖或协调发布。
- 示例操作 `{"op":"append","path":["projects","alpha","overheads"],"value":{"id":"support","name":"软件看护","owner":"p0","scope":"project","mode":"rate","rate":0.2}}`。用原 revision 和全部能力标记预演后再提交。项目范围、阶段或工作日历变化后重新核对总量与超载。冻结同时保护公共投入、未指派拟投入和零人日排期。
- 两类节点都可设置 kind（类型名，去除首尾空格后 1–20 个 UTF-16 代码单元）、order（同级顺序，非负安全整数，较小者在前）、description（Markdown 原文，最多 10000 个 UTF-16 代码单元）。未设置 kind 时汇总节点默认 L2，任务默认 L3。未设 order 的节点排在有序节点之后，同序沿用原顺序。层级由父子关系决定。
- 任务可选 actual 为实际完成日期。实际完成要求已排期，日期不晚于北京时间今天。改期请保留基线与实际完成，避免移动已完成任务。
- report、preview 按原结构返回 features、各节点的直属 tasks 和项目 rootTasks，返回解析后的 kind。通过 parentId 还原层级。每个任务仅出现一次，effort 只统计有成员且有日期的特性与公共投入。demand 返回 total、scheduled、pending，每项含 days 和 months。overheads 额外返回推算的 start、end、days、timeline。汇总节点对所有后代任务计算计划 end、实际 actual 和当前交期 due，逐项取最晚日期，缺项返回空字符串。任务 due 优先用实际交付，未完成时采用计划交期与实际准出日中较晚的一天。baseline 与 delivery.releaseBaseline 由所选项目快照的排期推导，汇总节点按快照中全部后代任务取最晚日期，缺项为空。delta 是当前交期相对基线的工作日差，使用快照日历，正延期、负提前，排除较早日并计入较晚日。仅跨休息日时 delta 为 0，须比较日期判断早晚。缺少基线或交期时为 null。登记实际完成不会重算已排人力。
- 任务可选 profile 表示逐日投入。按 start 起的工作日顺序排列，长度 1 至 3600，元素为 null 或 0 至 1 之间的投入量（人日），最多两位小数。null 和数组结束后均沿用 rate，0 暂停。完成日只扣剩余工作量。改期或变更日历后按工作日顺序移动，改 rate 只影响默认日。report 与 preview 中 workdays 统计正投入天数，span 为包含暂停的工作日总数，有 profile 时 timeline 逐日返回 {day,load}，含暂停日。最晚完成日为 2099-12-31。
- 可对任务的 profile 整体 set（包括首次新增）或 remove 恢复均匀投入。例如将路径 ["projects","alpha","features","a","tasks","at1","profile"] 设为 [null,null,null,0,0,0,0,0,0.5]。先 preview 核对交期与全组剩余冲突。协调多项时一次提交所有受影响特性的变更，每个项目均需写权限。
- ops 是有序数组。set 替换已存在字段或写入日期覆盖。append 在目标数组末尾添加完整对象。remove 移除数组实体或日期覆盖。路径以 data 为根，数组按 id 寻址，不用下标。完整替换 windows 用 set。上述可选字段允许首次 set 和整字段 remove。改挂汇总节点时 set 其 parentId，移回项目根可 remove 该字段。移动任务时同一批次先 remove 再将完整任务 append 到目标 tasks 或 rootTasks。首次向 rootTasks 执行 append 会自动创建数组。删除汇总节点前须一并处理子节点，整批按最终结构校验。想撤销时基于最新 revision 提交反向修改。

## 示例

先发 `{"op":"list"}`，再发 `{"op":"read","group":"demo"}`，核对对象与版本。以下例子仅针对未变更的示例组。

```json
{"op":"preview","group":"demo","ops":[{"op":"set","path":["projects","alpha","features","a","tasks","at0","start"],"value":"2027-01-06"},{"op":"set","path":["projects","alpha","features","a","tasks","at0","rate"],"value":0.5}]}
```

如需实际保存，将 op 改为 batch，加入读取的 revision 和 action 变更摘要。超载仅提示，不会阻止写入。冲突中的 tasks 各行是项目 ID、任务 ID 和当日占用。按日期、成员和项目汇总后再向用户说明。

下例将示例组的汇总节点 a 挂到 b 下，并为它设置类型。检查 preview 中两个节点的 end、due 与项目 effort。保存时同样要带当前 revision。

```json
{"op":"preview","group":"demo","ops":[{"op":"set","path":["projects","alpha","features","a","parentId"],"value":"b"},{"op":"set","path":["projects","alpha","features","a","kind"],"value":"模块"}]}
```
