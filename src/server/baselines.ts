import { deriveBaseline, type BaselineMap } from "../domain/baselines.ts";
import type { Data, Project } from "../domain/plan.ts";
import { samePlanValue } from "../domain/planValue.ts";
import { indexTree, workLineage } from "../domain/tree.ts";
import { readSnapshots, snapshotDates } from "./snapshots.ts";
import { check, validate } from "./validate.ts";
import type { Store } from "./service.ts";

// Resolve existing and newly chosen references before any mutation commits.
// Read each distinct team version once per request, in bounded D1 batches.
export async function resolveBaselines(
  db: Store,
  group: string,
  { revision, generation }: { revision: number; generation: string },
  data: Data,
) {
  const refs = new Map<number, Project[]>();
  for (const p of data.projects) {
    for (const ref of new Set([p.review?.original, p.review?.baseline])) {
      if (ref === undefined) continue;
      check(
        Number.isSafeInteger(ref) && ref > 0 && ref <= revision,
        "请选择本组已有的评审版本",
      );
      const list = refs.get(ref) ?? [];
      list.push(p);
      refs.set(ref, list);
    }
  }
  if (!refs.size) return;
  const result: BaselineMap = Object.create(null);
  const versions = [...refs.keys()];
  for (let i = 0; i < versions.length; i += 6) {
    const chunk = versions.slice(i, i + 6);
    const batch = await readSnapshots(
      db,
      group,
      { revision, generation },
      chunk,
    );
    for (const [ref, frozen] of batch) {
      for (const p of refs.get(ref)!) {
        const project = frozen.data.projects.find((x) => x.id === p.id);
        check(project, "所选版本不包含当前项目，请重新选择基线");
        const key = p.review?.original === ref ? "original" : "approved";
        (result[p.id] ??= {})[key] = deriveBaseline(
          frozen.data,
          p,
          ref,
          snapshotDates(frozen, project),
        );
      }
    }
  }
  return result;
}

// Manual dates in legacy plans are historical evidence. Allow only a
// structural transfer of existing values, or an exact undo of a deletion.
type Tree = ReturnType<typeof indexTree>;
function changedHistory(old: Tree | undefined, tree: Tree) {
  const oldIds = new Set<string>();
  if (old)
    for (const n of old.rows) {
      oldIds.add(n.id);
      const record = n.task ?? n.feature!;
      for (const id of record.lineage ?? []) oldIds.add(id);
      if (record.splitFrom) oldIds.add(record.splitFrom);
      if (n.task?.mergedFrom) oldIds.add(n.task.mergedFrom);
    }
  for (const n of tree.rows) {
    const prior = old?.byId.get(n.id);
    // A retired node may still be the identity of an active merged task.
    if (!prior && oldIds.has(n.id)) return true;
    const value = n.task ?? n.feature!;
    const previous = prior?.task ?? prior?.feature;
    const source = old?.byId.get(n.parentId)?.task;
    const from =
      !prior && source && tree.byId.get(n.parentId)?.feature
        ? source
        : undefined;
    const child =
      prior?.feature && n.task && prior.children.length === 1
        ? prior.children[0].task
        : undefined;
    // Only a structural conversion may assign a lineage. Ordinary saves
    // may fill a legacy path from its exact server-side evidence.
    let expected = previous?.lineage;
    if (from) {
      if (!n.task || value.splitFrom !== from.id) return true;
      expected = [n.id, ...workLineage(old!, old!.byId.get(from.id)!)];
    } else if (prior?.task && n.feature) {
      expected = workLineage(old!, prior);
    } else if (prior?.feature && n.task) {
      if (child) {
        if (n.task.mergedFrom !== child.id || tree.byId.has(child.id))
          return true;
        expected = workLineage(old!, prior.children[0]);
      } else {
        if (
          prior.children.length ||
          value.lineage?.length !== 1 ||
          oldIds.has(value.lineage[0]) ||
          tree.byId.has(value.lineage[0])
        )
          return true;
        oldIds.add(value.lineage[0]);
        expected = value.lineage;
      }
    } else if (prior && !expected && value.lineage && previous?.splitFrom) {
      expected = workLineage(old!, prior);
    }
    if (JSON.stringify(value.lineage) !== JSON.stringify(expected)) return true;
    if (
      value.splitFrom !== previous?.splitFrom &&
      !(from && value.splitFrom === from.id)
    )
      return true;
    if (
      n.task?.mergedFrom !== prior?.task?.mergedFrom &&
      !(child && n.task?.mergedFrom === child.id) &&
      !n.feature
    )
      return true;
    if (
      value.baseline !== previous?.baseline &&
      !(from && value.baseline === from.baseline) &&
      !(child && !previous?.baseline && value.baseline === child.baseline)
    )
      return true;
    const release = n.task?.delivery?.releaseBaseline;
    if (
      n.task?.delivery &&
      release !== prior?.task?.delivery?.releaseBaseline &&
      !(from && release === from.delivery?.releaseBaseline) &&
      !(child && release === child.delivery?.releaseBaseline)
    )
      return true;
  }
  return false;
}

export async function protectBaselines(
  db: Store,
  group: string,
  team: { revision: number; generation: string },
  before: Data,
  next: Data,
  restore: boolean,
) {
  const old = new Map(before.projects.map((p) => [p.id, p]));
  let changed = false;
  const newIds: [string, string][] = [];
  for (const p of next.projects) {
    if (restore) {
      if (p.review?.actual) p.review = { actual: p.review.actual };
      else delete p.review;
      continue;
    }
    const prev = old.get(p.id);
    check(
      !prev?.review?.original || p.review?.original === prev.review.original,
      "立项基线已锁定，请仅更新批准基线",
    );
    check(
      !prev?.review?.baseline || p.review?.baseline,
      "不能清空已选批准基线，请选择有效版本",
    );
    const prior = prev && indexTree(prev);
    const tree = indexTree(p);
    if (changedHistory(prior, tree)) changed = true;
    // Overheads and tasks have separate lifetimes but share a ledger key.
    const overheads = new Set(prev?.overheads?.map((o) => o.id));
    const added = new Set<string>();
    for (const n of tree.rows) {
      const previous = prior?.byId.get(n.id);
      if (!previous) added.add(n.id);
      else if (
        previous.feature &&
        !previous.children.length &&
        n.task?.lineage?.length === 1
      )
        added.add(n.task.lineage[0]);
    }
    for (const o of p.overheads ?? [])
      if (!overheads.has(o.id)) added.add(o.id);
    for (const id of added) newIds.push([p.id, id]);
    if (!prev) newIds.push([p.id, ""]);
  }
  // Probe the two indexes only for additions. An empty id checks whether
  // a newly introduced project would inherit private accounting history.
  const reused =
    newIds.length &&
    (await db.one(
      `SELECT 1 FROM json_each(?) candidate
      WHERE EXISTS (SELECT 1 FROM work_identities
        WHERE team=? AND project=json_extract(candidate.value,'$[0]') AND node=json_extract(candidate.value,'$[1]'))
      OR EXISTS (SELECT 1 FROM work_heads
        WHERE team=? AND project=json_extract(candidate.value,'$[0]') AND task=json_extract(candidate.value,'$[1]'))
      OR (json_extract(candidate.value,'$[1]')='' AND EXISTS (SELECT 1 FROM work_heads
        WHERE team=? AND project=json_extract(candidate.value,'$[0]'))) LIMIT 1`,
      JSON.stringify(newIds),
      group,
      group,
      group,
    ));
  const baselines = await resolveBaselines(db, group, team, next);
  if (!changed && !reused) return baselines;
  const previous = await db.one<{ data: string }>(
    "SELECT data FROM plan_versions WHERE team=? AND revision<? ORDER BY revision DESC LIMIT 1",
    group,
    team.revision,
  );
  check(
    previous && samePlanValue(next, validate(JSON.parse(previous.data))),
    reused
      ? "该编号已用于历史计划或投入，请使用新编号。"
      : "特性承诺由项目基线统一管理，不能修改历史日期或拆分来源。请刷新后重试",
    409,
  );
  return baselines;
}
