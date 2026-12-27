import test from "node:test";
import assert from "node:assert/strict";
import {
  issueDraft,
  issueMarkdown,
  jiraCloudFields,
} from "../src/integrations/issues.ts";
test("工单草稿只取稳定来源、名称和 Markdown，父子关系与 Jira 类型、项目映射独立", () => {
  const feature = { id: "f", name: "特性", tasks: [] },
    task = {
      id: "t",
      name: "子项",
      description: "**验收**",
      days: 1,
      owner: "private",
    };
  const parent = issueDraft("group", "p", feature);
  const draft = issueDraft("group", "p", feature, task);
  assert.equal(parent.source.id, "f");
  assert.equal(draft.source.parentId, "f");
  assert.equal(issueMarkdown(draft), "# 子项\n\n**验收**");
  assert.doesNotMatch(JSON.stringify(draft), /private/);
  const doc = { type: "doc", version: 1, content: [] };
  const fields = jiraCloudFields(
    draft,
    { projectId: "10", issueTypeId: "20", parentIssueId: "30" },
    (md) => {
      assert.equal(md, task.description);
      return doc;
    },
  );
  assert.deepEqual(fields, {
    project: { id: "10" },
    issuetype: { id: "20" },
    parent: { id: "30" },
    summary: task.name,
    description: doc,
  });
  assert.equal(
    jiraCloudFields(parent, { projectId: "1", issueTypeId: "2" }, () => doc)
      .description,
    undefined,
  );
});
