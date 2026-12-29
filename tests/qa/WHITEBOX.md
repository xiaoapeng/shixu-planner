# 协作与编辑回归用例

以下脚本用于黑盒复现和修复后回读。浏览器用例使用独立回环服务、SQLite 内存库和合成数据。重启验证使用独立临时目录和本地 Miniflare。请在与被测版本一致的隔离副本中构建，避免运行期间更换浏览器资源。不要接入生产计划。

从仓库根目录运行。浏览器脚本使用 Playwright。若未在项目中安装，可用环境变量 `PLAYWRIGHT_MODULE` 指定已有 Playwright 的 ESM 入口，`CHROME_PATH` 指定本机 Chrome 可执行文件。可用 `WB_MOBILE=1` 模拟 390 × 844 触摸环境，真机行为需单独验证。

```sh
npm run build:portable
node tests/qa/run-whitebox.mjs decimal-caret effort-caret repair-limit
node tests/qa/whitebox-calendar-undo-base.mjs
WB_MOBILE=1 node tests/qa/whitebox-paste-sync.mjs
WB_ENGINE=webkit node tests/qa/whitebox-date-reset.mjs
WB_ENGINE=webkit WB_MOBILE=1 node tests/qa/whitebox-rotate.mjs
```

批量入口 `node tests/qa/run-whitebox.mjs` 逐个启动独立进程，最后列出失败的短名。也可在命令后列出要跑的短名。默认 Chromium 87 份，WebKit 和 Firefox 各 86 份，少一份依赖 CDP 的 ime。批量入口与仓库原有验收入口分开。长时间停传、限速、性能、迁移、重启以及排期和协调专项不计入这组。

使用共享浏览器入口的脚本可通过 `WB_ENGINE` 选择本地 Playwright 配套的 `webkit` 或 `firefox`。默认使用 Chromium。Firefox 的触摸模式只模拟窗口、像素比例与触摸输入。依赖 CDP 的输入法、限速或堆分析脚本需要 Chromium。

下表用短名表示 `tests/qa/whitebox-短名.mjs`。检查退出码和回读数据。故障注入用例中，有意阻断的网络请求本身不代表测试失败。

| 记录 | 短名 | 复现要点与验收 |
| --- | --- | --- |
| WB45、51、57 | save-response、offline-revert、offline-undo | 提交成功后丢响应，部分用例再断补读。核对恢复后的草稿、撤销与重做，不能重复提交。 |
| WB54、55、68、76 | version-fields、version-switch、version-identities、version-repair | 核对旧新路径、同名编号、类型、实际排序、投入率与两类曲线。切换版本后旧错误不应残留。 |
| WB56、73 | calendar-history、calendar-undo-base | 另一端修改日历后，恢复原值再另改一天并撤销两次。旧草稿应保留原基准。重做后的有效草稿可提交。 |
| WB60、61、69 | switch-poll、stream-poll、event-errors | 检查切组、失效请求、持续慢传与停传。快速重连用例模拟 SSE 首包指定短重试间隔。 |
| WB62、63、65 | rate-conflict、paste-sync | 比较整串与逐键输入，核对另一端修改或锁定。采用最新排期应保留本端标题。 |
| WB64 | mode-cache | 排期方式、交付模式、修复策略往返，穿插切页和另一任务改名，回读原设置。 |
| WB66、67、74 | release-conflict、free-preview、release-withdraw | 保护准出状态、释放日期及台账。撤回后切单阶段，再保留本地测试周期，不能产生额外准出事件。 |
| WB70 | review-refresh | 版本列表或明细延迟、失败时不确认旧结论，恢复后核对输入。仅反馈变更不必等待新计划快照。 |
| WB71 | restore-pending | 恢复中不能重选文件或再次确认。检查只写一次并回读目标项目名。 |
| WB72 | calendar-read | 延迟读取 CSV，另一端只改项目名应正常导入，日历变化时提示重新选择。 |
| WB75 | frozen-choice | 同一修改分别落在冻结期内外，核对能否保留本地设置以及改名是否保存。 |
| WB77 | calendar-offline | 回包与首次补读丢失，覆盖未再操作、反向编辑、撤销、继续编辑和另一端再次提交。 |
| WB78 | overhead-scope | 按投入率切为各阶段再切回，核对自定义日期、阶段和全周期三种原范围。 |
| WB79 | release-midnight | 只控制浏览器时钟，模拟请求跨过北京时间零点。开发、修复的释放量应与勾选时相符，日期变化时应在写入前核对。 |
| WB80 | stalled-verify | 保存丢回执或版本冲突后，核对读取在响应头前或正文中停住，应解除忙状态并保留草稿或确认提交。分块持续慢传不能被误中止。 |
| WB81 | feedback-equivalent | 原反馈剩余 0.65 时粘贴 0.650 并按 Esc，比较 0.651 和 0.65 的校验、离开提示与实际投入互斥。 |
| WB82 | hierarchy-unknown | 添加子项、拆分分别模拟已写入和未写入，保存和回读双中断时不能断言原工作不变。 |
| WB83 | hierarchy-continue | 双中断后继续修改拆分人日或子项名称，重连后核对第一笔结果，后续未提交的输入应可复制。 |
| WB84 | work-stall | 本地服务扣住执行反馈和实际投入回执，检查只提交一次、恢复轮询，与计划保存对照。 |
| WB85 | undo-history | 撤销或重做后，响应和首次回读中断，重连前打开变更记录再关闭，应仍可重做或撤销。 |
| WB86 | late-commit、calendar-late | 原请求在重试预读前、预读后写入前、第二次写入后落库，核对新建和编辑的后续输入。 |
| WB87 | confirm-author | 两名编辑者独立保存相同标题，一端未送达，核对另一端的操作不能恢复本人撤销入口。 |
| WB88 | work-wakeup | 迟到的执行回执不能覆盖唤醒后重新读取的更新版计划。仅模拟旧截止时间到达，读写走本地服务。 |
| WB89 | late-commit | 设置 WB_LATE="lostTwice readUnchanged readFirst"，两次提交均未收到回执时保留原请求的核对能力。 |
| WB90 | upload-boundary | 上行 6 KiB/s 下连续传输约 126 KB 与 132 KB，比较响应时间、写入次数、回读结果。可用 WB_UPLOAD="8 6 4" 扩展。 |
| WB91 | late-commit | WB_EXTRA=1，WB_LATE="lostTwice readUnchanged"。第一笔迟交后另一端仅改项目名，核对隔版同步时的原值草稿。 |
| WB91 回归 | multi-field | 2–5 次提交跨版后，覆盖名称、负责人、工作量、他端描述及项目名。默认 8 轮，WB_ROUNDS=16 可加测最后一笔成功的对照。 |
| WB92 | date-reset、complete-invalid | WebKit 拒绝完成日期后，投入从 0.123 修正为 0.75，空日期不得阻止保存。检查原生表单有效性和服务端回读。 |
| WB93 | rotate | 1024×640 点击末行，切换至 640×1024 后取消。分别用默认点击、WB_MOBILE=1 触摸和 WB_KEYBOARD=1 回车打开，原行应可见。 |
| WB94 | reopen、key-reading | WebKit 树视图点击首项后 Esc，再次点击。用 WB_ROWS="199 200 201 500" 比较长列表阈值，WB_PRESS=65 延长鼠标按压，WB_MOBILE=1 改用触摸。key-reading 单测可设 WB_ROWS=250 验证键盘跨屏滚动。 |
| WB95 | repair-limit | 先填超限的修复预留或开发投入，再调整另一字段使原输入合法。验证按总量分配、分别估算、撤销重做、超精度拦截与保存回读。 |
| WB96 | decimal-caret、effort-caret | 在两位数字中间插入小数分隔符，下一键应在小数点后、原末位前。核对修复预留及实际人日的保存值。Chromium 设置 WB_IME=1 增测输入法合成。repair-limit 设置 WB_SEPARATOR=， 可用中文逗号逐键输入。 |
| 弱网长测 | native-soak | 服务端已落库，但保存和核对先后停在响应头之前或正文中途。默认 24 轮，每轮约 31 秒。检查取消请求、编辑和改回、他端更新、版本和写入数。可设 WB_ROUNDS 调整。 |
| 三端并发 | three-clients | 两端同时改名称与投入，交替先提交。每轮一笔成功、一笔版本冲突，合并后再保存。触摸端丢弃推送，轮询应恢复两个字段且不产生写入。默认 8 轮，可设 WB_ROUNDS。 |

新旧页面并存可在另一隔离目录从 `6237d3a` 构建独立版，把 `WB_BASELINE` 指向该目录内包含 index.html 和 assets 的构建输出，再运行 three-clients。默认旧页面改投入，设置 `WB_OLD_TITLE=1` 则由旧页面改名称。仅替换一端静态文件，两端写入均使用本次的内存服务。该对照核实旧端请求没有 writeId，新端请求携带 writeId。
| WB87 回归 | receipt-restart | 默认 SQLite 与本地 Miniflare D1 各 108 轮并发和 13 次重开，覆盖旧客户端、相同内容、回读、轮询和 100 条历史边界。可用 WB_ENGINES=sqlite 单测。 |

单独复核时可限定用例。以下示例仅在进程内修改测试条件。

```sh
WB_FIELDS='locked validLock' node tests/qa/whitebox-paste-sync.mjs
WB_MODES='after nested tab' node tests/qa/whitebox-mode-cache.mjs
WB_REFRESH='仅反馈 延迟 对比失败' node tests/qa/whitebox-review-refresh.mjs
WB_CAL_CASES='改回原值 撤销 另一端改日历' node tests/qa/whitebox-calendar-offline.mjs
WB_STALL=1 node tests/qa/whitebox-switch-poll.mjs
```

## 多人协作性能复测

### 树视图与原生弹窗

分别运行 `WB_ENGINE=webkit node tests/qa/whitebox-tree-perf.mjs 50 6`、`WB_ENGINE=webkit node tests/qa/whitebox-tree-perf.mjs 2500 6`。第三个参数加 `native` 可保持相同树视图并仅打开单按钮原生弹窗。第一轮预热不计，输出从点击或直接调用到第二次动画帧的中位数，另统计滚动 80 帧的间隔。相同方式可换 Chromium 和 Firefox。未命中点击应先检查 reopen，不能当成一次成功的慢渲染。

本地 1280×800 无头环境中，50 项增至 2500 项时，页面元素从 2135 增至 95235。WebKit 26.5 和 Firefox 153 打开原生弹窗的耗时也随之增加。只改背景模糊或行样式不足以消除这部分成本。评估减少屏外挂载行数的方案时，同时检查回到原行、键盘、页内查找、拖动、展开和变高行。并行测试会影响绝对耗时。

### 消息通知与计划回读

运行 `node tests/qa/whitebox-remote-perf.mjs`。合成组有 2500 个执行项，当前项目默认占 2499 行。另一项目分别提交反馈和改名，预热一次后每组测 7 次，检查草稿是否完好。用 `WB_VISIBLE=49` 对照相同数据量下的前台行数影响。可用 `WB_REPEAT` 调整采样次数。

`longRounds` 统计包含浏览器长任务的轮次。`jsMs` 为测量窗内脚本耗时中位数，`keyMs` 为收到目标版本轮询后 Playwright 按键调用往返中位数（毫秒），`pollBytes` 为轮询响应正文大小中位数（字节）。`expiry` 单独测提示消失时的开销。性能数字受设备、浏览器和同时运行的进程影响，不设固定毫秒断言。

2026 年 12 月 29 日在独立版另做 30 项计划的通知对照。同组 1、5、12 个订阅者各测 3 轮，`portable/events.mjs` 每次逐会话确认身份，按组只读一次版本与成员，通知阶段没有读取整份计划。分成 5 人和 7 人两组，只有变更所在组的页面收到通知并回读。保留逐会话校验。2500 项的合成计划即使只改一条反馈，每个受影响页面的后续回读正文也约 475 KB。评估增量读取时应核对组、身份、可见范围、起始版本以及版本缺口时的完整回读。

### 连续重试内存复核

`node tests/qa/whitebox-retry-heap.mjs same 2500 retry` 使用 Chrome 的堆统计与弱引用。在第 0、10、30、60 次编辑后分别回收两次，比较 `kb` 和 `live.plan`，再观察结束编辑后的变化。首参数可改用 `fail`（确认读取失败）、`reject`（明确拒绝）或 `ok`（正常提交）。末参数 `close` 表示放弃草稿，默认 `retry` 表示网络恢复后手动重试。

2026 年 12 月 29 日本地 Chrome 159 实测，同版核对场景中，修复前后 60 次重试的堆增量从 47,327 KiB 降为 1,070 KiB，存活完整计划从 61 份降为 1 份。比较的两版分别为 index-BVHYfFVo 与 index-BuGoAidH。仍需逐笔保留未决提交编号和草稿信息。不要将活动请求期间的总堆占用直接视为泄漏。

## 保存链路的职责与交叉检查

| 模块 | 负责的判断 | 变更后优先复核 |
| --- | --- | --- |
| `src/server/service.ts` | 按当前身份、组版本写入。仅向提交账号返回本版本的确认编号。 | 同名协作者、版本冲突、新旧客户端混用及重开数据库。 |
| `src/ui/api.ts` | 记录传输进展，区分明确拒绝和响应中断。 | 保存、冲突补读、执行反馈分别在响应头前和正文中停传。 |
| `src/ui/planSave.ts` | 核对提交编号、工作组、账号、版本、动作与计划内容。同版内容相同可复用原计划。 | 同标题不同作者、迟交、连续重试时的完整计划留存数。 |
| `src/ui/App.tsx` | 串行接收有效版本，关联待确认操作，管理撤销与重做。 | 切组、会话恢复、无关弹窗、晚到回执。 |
| `src/ui/DraftReview.tsx`、`src/ui/draft.ts` | 记录曾经提交的字段并合并各次编辑，明确哪些值需要用户取舍。 | 多次未确认后改回原值、跨版本更新和保护范围变化。 |

2026 年 12 月 29 日对 `src` 中 121 个 TypeScript 模块的静态检查发现 507 条去重的项目内运行时依赖，未发现循环依赖。领域层的 77 条运行时依赖均指向领域层。该检查覆盖静态导入、再导出和字符串字面量的动态导入，不判断运行时事件顺序。

后续拆分建议优先把 `App.tsx` 中待确认操作的登记、失效和匹配提成可单测的状态转换。编辑器保留字段合并规则，网络层继续只报告传输结果。拆分前后应对照 WB85–91，尤其是已写入、未写入、另一端写入相同值三种结果。

## 2026 年 12 月 29 日复测记录

基于 `6237d3a` 和当时工作区，独立版入口为 `index-DylPzBJ1.js`。以下是本机隔离验证结果，未连接线上工作组。脚本次数包括不同浏览器对同一用例的复测。

| 检查 | 结果 |
| --- | --- |
| 源码包解压后使用 Node.js 24.24.0、npm 11.21.3 执行 npm ci | 521 项测试、类型检查、两种构建、46 份浏览器与本地 D1 验收、87 份 Chromium 白盒脚本通过。 |
| 白盒跨浏览器复测 | Chrome 159 通过 87 份，WebKit 26.5 与 Firefox 153 各通过 86 份。使用无头引擎和触摸模拟，未覆盖真机。 |
| 新旧页面并存 | 每个引擎分别由旧页面改名称或投入，各 28 轮，共 168 轮。两端各先写入一半轮次，第三端无意外写入。 |
| 升级和并发写入 | SQLite 与本地 Miniflare D1 各通过 4 项升级测试、108 轮并发和 13 次重开。 |
| 慢速上传 | Chrome 下约 126 KB 和 132 KB 两组，分别测 1.25、1.5、2、3、4、6、8 KiB/s。14 次均只写一次。更低速时两次进度事件可能间隔超过 15 秒，应检查草稿与重试。 |
| 保存后停传 | 服务端已保存，页面先后遇到提交响应和确认响应停传。Node.js 24 干净安装后 Chrome 48 轮、WebKit 和 Firefox 各 16 轮，均能恢复并核对草稿。 |

较早一轮并行测试中，登录队列用例曾出现 HTTP 503。同一副本复跑及后续干净安装通过。不要据此推断生产环境下的并发容量。构建仍有大分块和框架静态分析提示，未执行生产部署。

黑盒末轮的里程碑用例曾在布局稳定前读取日期坐标。按下时的列与弹窗日期一致。改为等待布局并比对按下位置后，在干净安装的独立版上连续执行更新后的 `tests/browser/markers.mjs` 5 次均通过。
