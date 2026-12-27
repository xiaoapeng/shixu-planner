import { deriveBaseline, type BaselineMap } from "../domain/baselines.ts";
import type { Data, Project } from "../domain/plan.ts";
import { indexTree } from "../domain/tree.ts";
import { check, checkStoredPlan, validate } from "./validate.ts";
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
    const rows = await db.all<{ revision: number | null; data: string | null }>(
      `SELECT v.revision,v.data FROM teams t
       LEFT JOIN plan_versions v ON v.team=t.id AND v.revision IN (SELECT value FROM json_each(?))
       WHERE t.id=? AND t.revision=? AND coalesce((SELECT value FROM security WHERE id='site-generation'),'')=?`,
      JSON.stringify(chunk),
      group,
      revision,
      generation,
    );
    check(rows.length, "工作组已更新，请刷新后重新核对项目基线", 409);
    for (const row of rows) {
      check(
        rows.length === chunk.length && row.data && row.revision !== null,
        "所选快照不存在，请核对版本和工作组",
      );
      const snapshot: Data = JSON.parse(row.data);
      checkStoredPlan(snapshot);
      for (const p of refs.get(row.revision)!) {
        check(
          snapshot.projects.some((x) => x.id === p.id),
          "所选版本没有这个项目，请重新选择基线",
        );
        const key =
          p.review?.original === row.revision ? "original" : "approved";
        (result[p.id] ??= {})[key] = deriveBaseline(snapshot, p, row.revision);
      }
    }
  }
  return result;
}

// Manual dates in legacy plans are historical evidence. Allow only a
// structural transfer of existing values, or an exact undo of a deletion.
function changedHistory(before: Project | undefined, after: Project) {
  const old = before && indexTree(before);
  const tree = indexTree(after);
  for (const n of tree.rows) {
    const prior = old?.byId.get(n.id);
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
  revision: number,
  before: Data,
  next: Data,
  restore: boolean,
) {
  const old = new Map(before.projects.map((p) => [p.id, p]));
  let changed = false;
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
    if (changedHistory(prev, p)) changed = true;
  }
  if (!changed) return;
  const previous = await db.one<{ data: string }>(
    "SELECT data FROM plan_versions WHERE team=? AND revision<? ORDER BY revision DESC LIMIT 1",
    group,
    revision,
  );
  check(
    previous &&
      JSON.stringify(next) ===
        JSON.stringify(validate(JSON.parse(previous.data))),
    "特性承诺由项目基线统一管理，不能修改历史日期或拆分来源。请刷新后重试",
    409,
  );
}
