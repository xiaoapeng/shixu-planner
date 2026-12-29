import type { Project, Task } from "./plan.ts";
import { indexTree } from "./tree.ts";

export function compareVersionTrees(before: Project[], after: Project[]) {
  const left = new Map(before.map((p) => [p.id, indexTree(p)]));
  const right = new Map(after.map((p) => [p.id, indexTree(p)]));
  const reordered = new Map<string, [number, number]>();
  // Rank only siblings retained under the same parent in both versions.
  // An insertion, removal or move to another parent must not flag the whole list.
  for (const [id, a] of left) {
    const b = right.get(id);
    if (!b) continue;
    for (const parent of [undefined, ...a.rows]) {
      if (parent?.task) continue;
      const parentId = parent?.id ?? "";
      const old = parent?.children ?? a.roots;
      const current = parent ? b.byId.get(parentId)?.children : b.roots;
      if (!current) continue;
      const ranks = new Map<string, number>();
      let rank = 0;
      for (const n of old)
        if (b.byId.get(n.id)?.parentId === parentId) ranks.set(n.id, ++rank);
      rank = 0;
      for (const n of current) {
        const previous = ranks.get(n.id);
        if (previous === undefined) continue;
        rank++;
        if (previous !== rank && n.task) reordered.set(n.id, [previous, rank]);
      }
    }
  }
  function metadata(projects: Project[], trees: typeof left) {
    return projects.map((p) => ({
      ...p,
      rootTasks: undefined,
      overheads: undefined,
      features: trees
        .get(p.id)!
        .rows.flatMap((n) =>
          n.feature
            ? [
                {
                  kind: n.kind,
                  ...n.feature,
                  tasks: undefined,
                  order: undefined,
                },
              ]
            : [],
        ),
    }));
  }
  return {
    before: metadata(before, left),
    after: metadata(after, right),
    reordered,
  };
}

export function profileChanges(
  a: Task["profile"] = [],
  b: Task["profile"] = [],
) {
  const indices: number[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    if ((a[i] ?? null) !== (b[i] ?? null)) indices.push(i);
  return indices;
}
