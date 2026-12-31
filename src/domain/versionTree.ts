import { dependencySignature } from "./relations.ts";
import { normalizeStudio, studioGraph } from "./studioOrder.ts";
import type { Data, Project, StudioLayout, Task } from "./plan.ts";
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
      studio: undefined,
      overheads: undefined,
      features: trees.get(p.id)!.rows.flatMap((n) =>
        n.feature
          ? [
              {
                kind: n.kind,
                ...n.feature,
                predecessors: dependencySignature(n.feature.predecessors),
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

type Batch = {
  rank: number;
  size: number;
  ids: ReadonlySet<string>;
  previews?: WeakMap<Batch, { limit: number; peers: string[] }>;
};
export type BatchChange = [Batch | undefined, Batch | undefined];
type Fixed = StudioLayout["fixed"][number];
type LayoutChange = {
  priority?: [number, number];
  batch?: BatchChange;
  fixed?: [Fixed | undefined, Fixed | undefined];
};

// Read either side of a batch change in that version's priority order.
// A large split should not copy the complete roster into every history row.
export function changedBatchPeers(
  id: string,
  source: Batch | undefined,
  target: Batch | undefined,
  limit = Infinity,
) {
  if (!source || limit <= 0) return [];
  // Every common member sees the same difference for this pair. When a
  // member leaves a batch entirely, the excluded row is specific to it.
  const shared =
    Number.isFinite(limit) && target?.ids.has(id) ? target : undefined;
  const cached = shared && source.previews?.get(shared);
  if (cached && (cached.limit >= limit || cached.peers.length < cached.limit))
    return cached.peers.slice(0, limit);
  const peers: string[] = [];
  for (const peer of source.ids) {
    if (id === peer || target?.ids.has(peer)) continue;
    peers.push(peer);
    if (peers.length >= limit) break;
  }
  if (shared) {
    source.previews ??= new WeakMap();
    source.previews.set(shared, { limit, peers: peers.slice() });
  }
  return peers;
}

// A fixed interval is a commitment on the calendar. Its end can change
// without changing today's task totals (e.g. an extra weekend).
export function fixedStudioChanges(before: StudioLayout, after: StudioLayout) {
  const left = new Map(before.fixed.map((f) => [f.id, f]));
  const changes = new Map<string, NonNullable<LayoutChange["fixed"]>>();
  for (const next of after.fixed) {
    const prev = left.get(next.id);
    if (
      !prev ||
      prev.from !== next.from ||
      prev.to !== next.to ||
      prev.rate !== next.rate
    )
      changes.set(next.id, [prev, next]);
    left.delete(next.id);
  }
  for (const [id, prev] of left) changes.set(id, [prev, undefined]);
  return changes;
}

function positions(layout: StudioLayout) {
  const batches = new Map<string, Batch>();
  layout.batches
    .filter((ids) => ids.length > 1)
    .forEach((ids, i) => {
      const batch = {
        rank: i + 1,
        size: ids.length,
        ids: new Set(ids),
      };
      for (const id of ids) batches.set(id, batch);
    });
  return {
    ids: new Set(layout.order),
    batches,
  };
}

// Inserting a new task or an unrelated batch must not flag every following row.
export function studioChanges(before: Data, after: Data) {
  const changes = new Map<string, LayoutChange>();
  const right = new Map(after.projects.map((p) => [p.id, p]));
  let oldGraph: ReturnType<typeof studioGraph> | undefined;
  let nextGraph: ReturnType<typeof studioGraph> | undefined;
  for (const p of before.projects) {
    const q = right.get(p.id);
    if (!q || (!p.studio && !q.studio)) continue;
    const old =
        p.studio ??
        normalizeStudio(before, p, (oldGraph ??= studioGraph(before))),
      next =
        q.studio ??
        normalizeStudio(after, q, (nextGraph ??= studioGraph(after)));
    const a = positions(old),
      b = positions(next);
    // Membership is disjoint within a version. One shared member identifies
    // the only possible matching batch, regardless of its rank or order.
    const unchanged = new Set<Batch>();
    for (const ids of old.batches) {
      const target = b.batches.get(ids[0]);
      if (target?.size === ids.length && ids.every((id) => target.ids.has(id)))
        unchanged.add(a.batches.get(ids[0])!);
    }
    const fixed = fixedStudioChanges(old, next);
    const retained = new Map(
      next.order.filter((id) => a.ids.has(id)).map((id, i) => [id, i + 1]),
    );
    let rank = 0;
    for (const id of old.order) {
      const now = retained.get(id);
      if (!now) continue;
      const change: LayoutChange = {};
      if (++rank !== now) change.priority = [rank, now];
      const from = a.batches.get(id),
        to = b.batches.get(id);
      if (from ? !unchanged.has(from) : to) change.batch = [from, to];
      const interval = fixed.get(id);
      if (interval) change.fixed = interval;
      if (change.priority || change.batch || change.fixed)
        changes.set(id, change);
    }
  }
  return changes;
}
