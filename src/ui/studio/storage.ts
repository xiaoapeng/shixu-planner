import { containers, validDate, type State } from "../../domain/plan.ts";
import { reconcileStudio } from "../../domain/studioReconcile.ts";
import { applyReviewedCascade, matchesSave } from "../planSave.ts";
import {
  replay,
  replace,
  type Base,
  type Command,
  type Draft,
} from "./draft.ts";

export type StudioSubmission = Pick<Draft, "actions" | "stepOffset"> & {
  cascade?: [string, string][];
};
export type Attempt = StudioSubmission & { writeId: string };
export type SavedDraft = Draft & { past?: Draft[]; attempts?: Attempt[] };

const MAX_STEPS = 500;

// The cancelled prefix is only a display offset. It never changes which
// operations are replayed, counted towards the limit or confirmed as written.
function numbering(stepOffset?: number) {
  return stepOffset &&
    Number.isSafeInteger(stepOffset) &&
    stepOffset > 0 &&
    stepOffset <= Number.MAX_SAFE_INTEGER - MAX_STEPS
    ? { stepOffset }
    : {};
}

// Undo shortens the current draft, not a request already sent to the server.
export function fitsStorage(actions: Command[], attempts: Attempt[] = []) {
  return (
    actions.length <= MAX_STEPS &&
    attempts.every((a) => a.actions.length <= MAX_STEPS)
  );
}

// Skip submitted commands only after matching the authenticated receipt
// and the complete result reconstructed from the original commands.
export function restoredSubmission(
  base: Base,
  before: State,
  latest: State,
  attempts: Attempt[],
) {
  if (latest.revision !== base.revision + 1 || !latest.confirmedWrite) return;
  const match = attempts.find((a) => a.writeId === latest.confirmedWrite);
  if (!match || !fitsStorage(match.actions)) return;
  try {
    const submitted = replay(base, match.actions, true);
    const data = structuredClone(replace(base.data, submitted.project));
    reconcileStudio(base.data, data);
    let action = "沉浸排期 · " + submitted.project.name;
    if (match.cascade !== undefined && !Array.isArray(match.cascade)) return;
    if (match.cascade?.length) {
      const selection = new Map(match.cascade);
      const ids = new Set(
        data.projects.flatMap((p) =>
          containers(p).flatMap((g) => g.tasks.map((t) => t.id)),
        ),
      );
      if (
        selection.size !== match.cascade.length ||
        match.cascade.some(
          ([id, date]) =>
            !ids.has(id) || typeof date !== "string" || !validDate(date),
        )
      )
        return;
      action = applyReviewedCascade(data, selection, action);
      reconcileStudio(base.data, data);
    }
    if (matchesSave(before, latest, data, action, match.writeId))
      return { ...match, actions: submitted.actions };
  } catch {
    // An obsolete or malformed local snapshot cannot prove a successful save.
  }
}

export function studioKey(viewer: string, group: string, project: string) {
  return "sx-studio-" + JSON.stringify([viewer, group, project]);
}

export function forgetDraft(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Storage access denied. */
  }
}

// Requests commonly repeat the entire current draft, including long daily
// profiles. Store the shared prefix once. Never refer to a future snapshot
// or infer that two requests succeeded just because their commands match.
type PackedAttempt = Omit<Attempt, "actions"> & {
  prefix: number;
  tail: Command[];
};
function packAttempt(actions: Command[], attempt: Attempt): PackedAttempt {
  const { actions: sent, ...receipt } = attempt;
  let prefix = 0;
  while (prefix < actions.length && prefix < sent.length) {
    const a = actions[prefix],
      b = sent[prefix];
    if (a !== b && JSON.stringify(a) !== JSON.stringify(b)) break;
    prefix++;
  }
  return { ...receipt, prefix, tail: sent.slice(prefix) };
}

// Undo can remove a large command from the live prefix while several
// submitted branches still share it. Pool only the detached commands.
function packAttempts(actions: Command[], attempts: Attempt[]) {
  if (!attempts.length) return { format: 1 };
  if (!actions.length && attempts.length === 1) return { format: 1, attempts };
  const packed = attempts.map((a) => packAttempt(actions, a));
  if (packed.filter((a) => a.tail.length).length < 2)
    return { format: 2, attempts: packed };
  const pool: Command[] = [];
  const indices = new Map<string, number>();
  function index(command: Command) {
    const key = JSON.stringify(command);
    const found = indices.get(key);
    if (found !== undefined) return found;
    const i = pool.push(command) - 1;
    indices.set(key, i);
    return i;
  }
  return {
    format: 3,
    pool,
    attempts: packed.map(({ tail, ...receipt }) => ({
      ...receipt,
      tail: tail.map(index),
    })),
  };
}

type StoredAttempt = Omit<PackedAttempt, "tail"> & {
  tail: Command[] | number[];
};
function unpackAttempt(
  actions: Command[],
  packed: StoredAttempt,
  pool?: Command[],
): Attempt {
  const { prefix, tail, ...receipt } = packed;
  if (
    typeof receipt.writeId !== "string" ||
    !Number.isInteger(prefix) ||
    prefix < 0 ||
    prefix > actions.length ||
    !Array.isArray(tail) ||
    prefix + tail.length > MAX_STEPS
  )
    throw Error("暂存的提交记录不完整");
  const sent = actions.slice(0, prefix);
  for (const entry of tail) {
    if (pool) {
      if (
        typeof entry !== "number" ||
        !Number.isInteger(entry) ||
        !pool[entry] ||
        typeof pool[entry] !== "object" ||
        Array.isArray(pool[entry])
      )
        throw Error("暂存的提交步骤不存在");
      sent.push(pool[entry]);
    } else {
      if (typeof entry !== "object" || !entry)
        throw Error("暂存的提交步骤不完整");
      sent.push(entry);
    }
  }
  return { ...receipt, actions: sent };
}

export function readDraft(key: string, base: Base): SavedDraft {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) || "null");
    if (
      (item?.format === 1 ||
        item?.format === 2 ||
        (item?.format === 3 && Array.isArray(item.pool))) &&
      item.revision === base.revision &&
      item.day === base.day &&
      Array.isArray(item.actions) &&
      fitsStorage(item.actions)
    ) {
      const past: Draft[] = [];
      // Older tabs could store an oversized request alongside a smaller
      // draft. Keep its pending warning, but never replay it as confirmation.
      const attempts: Attempt[] =
        item.format !== 1
          ? item.attempts.map((a: StoredAttempt) =>
              unpackAttempt(
                item.actions,
                a,
                item.format === 3 ? item.pool : undefined,
              ),
            )
          : Array.isArray(item.attempts)
            ? item.attempts.filter(
                (a: Attempt) =>
                  typeof a?.writeId === "string" && Array.isArray(a.actions),
              )
            : [];
      for (const a of attempts) {
        if (!numbering(a.stepOffset).stepOffset) delete a.stepOffset;
      }
      const draft = replay(base, item.actions, true, past);
      const offset = numbering(item.stepOffset);
      return {
        ...draft,
        ...offset,
        past: past.map((snapshot) => ({ ...snapshot, ...offset })),
        attempts,
      };
    }
  } catch {
    /* A malformed or obsolete local draft cannot replace a saved plan. */
  }
  return replay(base, []);
}
export function remember(
  key: string,
  base: Base,
  actions: Command[],
  attempts: Attempt[] = [],
  stepOffset?: number,
) {
  try {
    const fits = fitsStorage(actions, attempts);
    if ((!actions.length && !attempts.length) || !fits)
      sessionStorage.removeItem(key);
    else
      sessionStorage.setItem(
        key,
        JSON.stringify({
          ...packAttempts(actions, attempts),
          revision: base.revision,
          day: base.day,
          actions,
          ...numbering(stepOffset),
        }),
      );
    return fits;
  } catch {
    // Quota errors leave the previous value intact. Never offer a partial replay.
    forgetDraft(key);
    return false;
  }
}
