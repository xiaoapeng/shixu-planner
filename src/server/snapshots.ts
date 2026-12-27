import {
  containers,
  schedule,
  type Data,
  type Project,
} from "../domain/plan.ts";
import type { Store } from "./service.ts";
import { check, checkStoredPlan } from "./validate.ts";

type Frozen = {
  data: Data;
  size: number;
  dates: Map<string, Map<string, { end: string; release: string }>>;
};
type TeamVersion = { revision: number; generation: string };

// Cache only immutable inputs, never authorization decisions or projections onto
// a live tree. Different scoped adapters for a single connection share a key.
const stores = new WeakMap<object, Map<string, Frozen>>();
const maxEntries = 24,
  maxCharacters = 4_000_000;

export async function readSnapshots(
  db: Store,
  group: string,
  team: TeamVersion,
  versions: number[],
  missingStatus = 400,
) {
  const scope = db.snapshotScope ?? db;
  const cache = stores.get(scope) ?? new Map<string, Frozen>();
  stores.set(scope, cache);
  const key = (v: number) => JSON.stringify([team.generation, group, v]);
  // Pin the hits for this batch. A concurrent request may evict them while the
  // generation, membership revision and existence checks are in flight.
  const hits = new Map<number, Frozen>();
  for (const revision of versions) {
    const hit = cache.get(key(revision));
    if (hit) hits.set(revision, hit);
  }
  const rows = await db.all<{ revision: number | null; data: string | null }>(
    `SELECT v.revision, CASE WHEN v.revision NOT IN (SELECT value FROM json_each(?)) THEN v.data END AS data
     FROM teams t LEFT JOIN plan_versions v ON v.team=t.id AND v.revision IN (SELECT value FROM json_each(?))
     WHERE t.id=? AND t.revision=? AND coalesce((SELECT value FROM security WHERE id='site-generation'),'')=?`,
    JSON.stringify([...hits.keys()]),
    JSON.stringify(versions),
    group,
    team.revision,
    team.generation,
  );
  check(rows.length, "工作组已更新，请刷新后重新核对项目基线", 409);
  const result = new Map<number, Frozen>();
  for (const { revision, data } of rows) {
    check(
      rows.length === versions.length && revision !== null,
      "所选快照不存在，请核对版本和工作组",
      missingStatus,
    );
    let frozen = hits.get(revision);
    if (!frozen) {
      check(data, "快照内容不可用，请核对备份", 409);
      const plan: Data = JSON.parse(data);
      checkStoredPlan(plan);
      frozen = { data: plan, size: data.length, dates: new Map() };
    }
    result.set(revision, frozen);
    cache.delete(key(revision));
    cache.set(key(revision), frozen);
  }
  let size = 0;
  for (const entry of cache.values()) size += entry.size;
  for (const [id, entry] of cache) {
    if (cache.size <= maxEntries && size <= maxCharacters) break;
    cache.delete(id);
    size -= entry.size;
  }
  return result;
}

export function snapshotDates(frozen: Frozen, p: Project) {
  const hit = frozen.dates.get(p.id);
  if (hit) return hit;
  const dates = new Map<string, { end: string; release: string }>();
  for (const feature of containers(p))
    for (const t of feature.tasks) {
      const { end, release } = schedule(t, frozen.data.calendar);
      dates.set(t.id, { end, release });
    }
  frozen.dates.set(p.id, dates);
  return dates;
}
