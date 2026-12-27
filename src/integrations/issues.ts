import type { Feature, Task } from "../domain/plan.ts";

// Never pass a whole project, a team snapshot or an editor instance to a tracker.
export function issueDraft(
  group: string,
  project: string,
  ...source: [feature: Feature, task?: Task] | [parentId: string, task: Task]
) {
  const [feature, task] = source;
  const item = task ?? feature;
  if (typeof item === "string") throw Error("缺少工单节点");
  const parentId =
    typeof feature === "string"
      ? feature
      : task
        ? feature.id
        : feature.parentId;
  return {
    source: {
      group,
      project,
      id: item.id,
      ...(parentId ? { parentId } : {}),
    },
    summary: item.name.trim(),
    markdown: item.description ?? "",
  };
}
export type IssueDraft = ReturnType<typeof issueDraft>;
export function issueMarkdown(draft: IssueDraft) {
  return "# " + draft.summary + (draft.markdown ? "\n\n" + draft.markdown : "");
}
// A future server connector must resolve the Jira site's own create metadata
// and supply a tested ADF converter. This function performs no network I/O.
export function jiraCloudFields(
  draft: IssueDraft,
  target: { projectId: string; issueTypeId: string; parentIssueId?: string },
  toDocument: (markdown: string) => {
    type: "doc";
    version: 1;
    content: unknown[];
  },
) {
  return {
    project: { id: target.projectId },
    issuetype: { id: target.issueTypeId },
    ...(target.parentIssueId ? { parent: { id: target.parentIssueId } } : {}),
    summary: draft.summary,
    ...(draft.markdown ? { description: toDocument(draft.markdown) } : {}),
  };
}
