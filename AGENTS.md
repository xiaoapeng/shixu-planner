# 时序维护指南

- 先读 README.md 与 docs/rules.md。可复现的问题先在 tests/ 添加失败样例。业务规则有变化时同步更新文档和用例。
- src/domain/ 只做计算，禁止引用 React、运行时环境或数据库。排期、拖动预览和报表应复用同一套日历与人天算法。
- src/server/ 负责授权与版本检查。客户端隐藏控件仅是交互优化。任何写入都应覆盖越权、版本过期、畸形数据三类测试。身份只从经验证的服务端适配器获取。
- 托管与独立模式共用请求逻辑。改动数据库时编辑 db/schema.ts，运行 npm run db:generate，检查新 SQL 并测试两种适配器。已发布的迁移不可重写。
- 提交前运行 npm test、npm run typecheck、npm run build:portable、npm run build，并按 docs/acceptance.md 走受影响的浏览器路径。说明未验证部分。不要用生产计划做测试。
- 中文界面保持日期、单位和只读状态明确。保留触摸、键盘和表单操作路径。不要在日志、文档或前端包里写入凭据。禁止提交本地运行状态。
