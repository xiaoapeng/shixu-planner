import { pathLabeler } from "./names.ts";
import type { Data } from "./plan.ts";
import { indexTree } from "./tree.ts";

// Resolve against the whole visible group, before filtering by day, owner,
// status or search. A task keeps the same label in its card and its ledger.
function workEntries(data: Pick<Data, "projects">) {
  const entries: { id: string; name: string; parent: string; path: string }[] =
    [];
  function add(id: string, name: string, parent: string) {
    entries.push({ id, name, parent, path: parent + " / " + name });
  }
  for (const project of data.projects) {
    const parents = new Map<string, string>();
    for (const node of indexTree(project).rows) {
      const parent = parents.get(node.parentId) ?? project.name;
      if (node.task) add(node.id, node.name, parent);
      else parents.set(node.id, parent + " / " + node.name);
    }
    for (const o of project.overheads ?? [])
      add(o.id, o.name, project.name + " / 公共投入");
  }
  return entries;
}

function labelsFor(
  entries: ReturnType<typeof workEntries>,
  label = pathLabeler(entries),
) {
  return new Map(
    entries.map((entry) => [
      entry.id,
      { parent: entry.parent, ...label(entry) },
    ]),
  );
}

export function workLabels(data: Pick<Data, "projects">) {
  return labelsFor(workEntries(data));
}

export function comparedWorkLabels(
  before: Pick<Data, "projects">,
  after: Pick<Data, "projects">,
) {
  const a = workEntries(before);
  const b = workEntries(after);
  const label = pathLabeler([...a, ...b]);
  return [labelsFor(a, label), labelsFor(b, label)] as const;
}
