# 时序 · 项目与人力规划

从 [环境与启动](docs/environment.md) 开始。在 Node.js 24 下运行 `npm ci`、`npm test`、`npm run typecheck` 和 `npm run standalone`。首次打开后先在盾牌入口设置管理员密码，再创建正式组。默认组内是可编辑样例。

## 代码导航

| 路径 | 职责 |
| --- | --- |
| app/ | 托管版页面、登录和 API 接线 |
| src/domain/ | 无框架依赖的日历、工时、冲突和示例计划 |
| src/ui/ | React 工作台、甘特图、编辑器、报表 |
| src/server/ | 请求授权、版本控制和数据校验 |
| db/、drizzle/ | 数据库声明与有序 SQL 迁移 |
| portable/ | 独立部署入口和 SQLite 适配器 |
| [skills/shixu-planner/](skills/shixu-planner/SKILL.md) | 时序排期助手、Python 客户端、接口参考和图标 |
| tests/ | 使用 Node 内置测试运行器的回归用例 |
| scripts/、worker/、vendor/ | 构建与托管基础设施 |
| docs/ | [业务规则](docs/rules.md) · [环境与迁移](docs/environment.md) · [验收](docs/acceptance.md) · [托管底座参考](docs/hosting-starter.md) |

修改前请阅读 [AGENTS.md](AGENTS.md)。项目只在服务端保存业务数据，浏览器仅保存界面偏好。不要提交运行时数据库、个人信息、口令或导出的业务快照。

## 自动化和分发

见 [AI API](public/api-guide.md)。npm run pack:source 生成托管管理员下载包。不要在源码目录保存业务导出、密钥或调试日志。

## 随源码使用时序排期助手

仓库内的 [shixu-planner](skills/shixu-planner/SKILL.md) 是完整的 Skill 目录。可以直接使用其中的 Python 3 客户端，也可以把整个目录复制到支持本地 Skill 的工具中。提交 GitHub 时保留整个目录，尤其是 scripts、agents、references 和 assets。站点用户数据、管理员口令和个人 Token 均无需随代码迁移。

从项目根目录执行以下只读示例。先通过运行环境安全注入个人凭据，参见 [环境说明](docs/environment.md#ai-操作)。示例地址对应本机独立部署。

```sh
export SHIXU_URL=http://127.0.0.1:8787
printf '%s\n' '{"op":"list"}' | python3 skills/shixu-planner/scripts/client.py
```

运行 `npm test` 时如已安装 Python 3，会在内存数据库上验证客户端查询、变更预演和批量提交，不访问生产数据。更新 public/api-guide.md 后请同步 skills/shixu-planner/references/api.md，测试会校验两份内容。生成 Token 时请将 SHIXU_TOKEN_OUT 指向仓库外的私密文件。
