import { duplicateNames } from "./names.ts";
import type { Data } from "./plan.ts";
import { indexTree } from "./tree.ts";

// Resolve against the whole visible group, before filtering by day, owner,
// status or search. A task keeps the same label in its card and its ledger.
export function workLabels(data: Data) {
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
  const repeated = duplicateNames(entries);
  const samePath = duplicateNames(entries.map((e) => ({ name: e.path })));
  return new Map(
    entries.map(({ id, name, parent, path }) => {
      const suffix = samePath.has(path) ? " · 编号 " + id : "";
      return [
        id,
        {
          name: name + suffix,
          parent,
          path: path + suffix,
          repeated: repeated.has(name),
        },
      ];
    }),
  );
}
