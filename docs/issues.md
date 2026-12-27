# 工单对接边界

目前仅支持复制工单草稿，尚未连接外部工单系统。时序按需加载开源 Milkdown Crepe 编辑文档，启用 `preserveSource` 保留未修改的 Markdown 原文。预览与只读视图由 markdown-it 渲染，使用 `@mdit/plugin-tasklist` 展示不可勾选的任务清单。编辑器不上传图片。业务数据和工单草稿仍使用 Markdown 字符串，已有描述无需迁移。

[src/integrations/issues.ts](../src/integrations/issues.ts) 从任意汇总节点或执行项生成草稿。来源保留工作组、项目、特性 ID 及可选父 ID，剪贴板只写名称和正文。Jira Cloud 字段映射由独立函数处理，项目 ID、工单类型、可选父单 ID 和 Markdown 到 ADF 的转换器从外部传入。当前没有内置转换器或网络请求。接入时根据实际 Jira 版本选定适配器，Cloud v3 的多行字段使用 [Atlassian 文档格式](https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/)，可写字段依赖[建单元数据](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-post)。应使用成熟转换库并用目标站点测试列表、表格、链接和代码块。

## 后续接入建议

1. 创建工单和绑定已有工单应提供独立入口。建单前展示目标站点、项目、工单类型、字段和正文预览，绑定时先查询目标工单并核对标题和访问权。只有用户明确确认后才提交。节点类型和 Jira 层级、成员与 Jira 账号均按站点配置映射。
2. 服务端从已验证身份检查本地项目权限、组版本和 Jira 权限。凭据应由受控密钥服务保管，禁止写入工作组快照、浏览器或日志。服务端根据来源 ID 重新读取最新内容，避免信任浏览器传入的目标和角色。
3. 单独保存关联记录，使用工作组、来源特性 ID、站点 ID 与远端 issue ID 定位，项目归属变化时重新校验权限。展示用的 issue key 可更新。创建请求带幂等标识，远端超时先核对结果再重试，避免重复建单。解除绑定仅移除关联记录，不删除工单。
4. 初期建议用户主动推送并预览差异。冲突时保留双方内容供选择。拖动排期、撤销、恢复备份和自动避让均不触发外部修改。Jira 状态流转与本地实际完成分开确认。
