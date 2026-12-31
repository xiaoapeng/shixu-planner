import type { Data, Member } from "../domain/plan.ts";
import { samePlanValue } from "../domain/planValue.ts";
import { fingerprint } from "./tokens.ts";
import { check } from "./validate.ts";

// Keep rollback data with the affected membership, outside public history.
// The actor holds the digest. Only affected users have their own prior projects.
type StoredMember = Member & {
  undoDeletion?: { revision: number; original?: string; projects?: string[] };
};
export function publicMembers(rows: StoredMember[]): Member[] {
  return rows.map(({ id, name, manager, projects }) => ({
    id,
    name,
    manager,
    projects,
  }));
}

// Validation can reorder object fields, including the fields of a task.
// Keep every array in order, including the people, tasks and daily profiles.
function planFingerprint(plan: Data) {
  return fingerprint(
    JSON.stringify(plan, (_, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((k) => [k, value[k]]),
          )
        : value,
    ),
  );
}

export async function pruneGrants(
  before: Data,
  next: Data,
  members: StoredMember[],
  actor: Member,
  revision: number,
) {
  const remaining = new Set(next.projects.map((p) => p.id));
  if (before.projects.every((p) => remaining.has(p.id))) return;
  const original = await planFingerprint(before);
  for (const m of members) {
    const kept = m.projects.filter((id) => remaining.has(id));
    const changed = kept.length !== m.projects.length;
    if (changed || m.id === actor.id) {
      m.undoDeletion = {
        revision,
        ...(changed ? { projects: m.projects } : {}),
        ...(m.id === actor.id ? { original } : {}),
      };
      m.projects = kept;
    }
  }
}

export async function restoreGrants(
  stored: StoredMember[],
  next: Data,
  members: Member[],
  actor: Member,
  revision: number,
  submitted?: unknown,
) {
  const owner = stored.find((m) => m.undoDeletion?.original);
  check(
    owner?.undoDeletion?.revision === revision,
    "已无法撤销该次删除，请同步最新计划",
    409,
  );
  check(
    actor.manager && actor.id === owner.id,
    "仅原操作人可撤销该次删除",
    403,
  );
  // Earlier deletions used the stored order. The submitted order is only
  // eligible if validation has not changed any part of the submitted plan.
  const original = owner.undoDeletion.original;
  check(
    original === (await planFingerprint(next)) ||
      original === (await fingerprint(JSON.stringify(next))) ||
      (samePlanValue(submitted, next) &&
        original === (await fingerprint(JSON.stringify(submitted)))),
    "撤销时必须恢复原计划",
  );
  const byId = new Map(stored.map((m) => [m.id, m.undoDeletion]));
  for (const member of members) {
    const undo = byId.get(member.id);
    if (undo?.revision === revision && undo.projects)
      member.projects = undo.projects;
  }
}
