import { containers, validDate, type State } from "../../domain/plan.ts";
import { reconcileStudio } from "../../domain/studioReconcile.ts";
import { uid } from "../../runtime.ts";
import { applyReviewedCascade, matchesSave } from "../planSave.ts";
import {
  assignmentWindows,
  placementAt,
  type AssignmentHints,
} from "./assignment.ts";
import {
  replay,
  replace,
  STUDIO_UNDO_LIMIT,
  type Base,
  type Command,
  type Draft,
} from "./draft.ts";

export type StudioSubmission = Pick<Draft, "actions" | "stepOffset"> & {
  cascade?: [string, string][];
};
export type Attempt = StudioSubmission & { writeId: string };
type Placement = NonNullable<AssignmentHints["placement"]>;
type Month = Placement["navigation"];
type SessionHints = AssignmentHints & { navigation: Month; selected?: string };
type HintSource = SessionHints & {
  past?: readonly Pick<
    SavedDraft,
    "actions" | "stepOffset" | "startMonths" | "starts"
  >[];
};
export type SavedDraft = Draft &
  Partial<SessionHints> & {
    past?: (Draft & AssignmentHints)[];
    attempts?: Attempt[];
  };

const MAX_STEPS = 500;

// Only the mounted board can prove that commands still share identity.
// An undo cursor is worthwhile only for large drafts without pending writes.
const CURSOR_THRESHOLD = 256 * 1024;
export type DraftLog = {
  saved?: {
    key: string;
    token: string;
    base: Base;
    actions: Command[];
    commands?: Command[];
    attempts: Attempt[];
    offset: number;
  };
};
const hintsKey = (key: string) => key + ":hints";

// Only the active navigation chain can influence future suggestions. Keep
// the operated row (not necessarily the first in its batch) and scalar dates.
// Separate assignments in the same month must not share a window on restore.
function packHints(
  {
    navigation,
    selected,
    placement,
    startMonths,
    starts,
    past = [],
  }: HintSource,
  projectId: string,
  actions: Command[],
  offset = 0,
) {
  const moves: (Omit<Placement, "navigation" | "previous"> & {
    priorProject?: string;
  })[] = [];
  for (let p = placement; p && p.navigation === navigation; p = p.previous) {
    const { id, step, month, span, intermediate } = p;
    // Step zero describes an acknowledged move, not a command to replay.
    // A later version may temporarily remove the row from this project.
    moves.push({
      id,
      step,
      month,
      priorProject: step === 0 ? projectId : undefined,
      span: span?.start ? span : undefined,
      intermediate,
    });
  }
  const groups: { month: string; ids: string[] }[] = [];
  const indices = new Map<Month, number>();
  function index(origin: Month) {
    if (!indices.has(origin))
      indices.set(origin, groups.push({ month: origin.month, ids: [] }) - 1);
    return indices.get(origin)!;
  }
  startMonths?.forEach((origin, id) => {
    groups[index(origin)].ids.push(id);
  });
  // Undo only changes the origin of rows affected by assign/release. Refer
  // to positions in the existing command, not another copy of the IDs.
  const undo: Record<number, [number, number][]> = {};
  const undoStarts: Record<number, [string, string | null][]> = {};
  let after = startMonths;
  let laterStarts = starts;
  for (let i = past.length - 1; i >= 0; i--) {
    const snapshot = past[i];
    // Removing a net-zero prefix changes the offset. Its final snapshot is
    // still the state immediately before the first remaining command.
    const step = (snapshot.stepOffset ?? 0) + snapshot.actions.length - offset;
    const cmd = actions[step];
    if (step < actions.length - STUDIO_UNDO_LIMIT || !cmd) continue;
    // Only store differences, e.g. a typed date removed by clearing an
    // assignment. Null means untouched, "" means explicitly cleared.
    if (laterStarts !== snapshot.starts) {
      snapshot.starts?.forEach((value, id) => {
        if (value !== laterStarts?.get(id))
          (undoStarts[step] ??= []).push([id, value]);
      });
      laterStarts?.forEach((_, id) => {
        if (!snapshot.starts?.has(id))
          (undoStarts[step] ??= []).push([id, null]);
      });
      laterStarts = snapshot.starts;
    }
    if (cmd.kind !== "assign" && cmd.kind !== "release") continue;
    cmd.ids.forEach((id, n) => {
      const before = snapshot.startMonths?.get(id);
      if (before !== after?.get(id))
        (undo[step] ??= []).push([n, before ? index(before) : -1]);
    });
    after = snapshot.startMonths;
  }
  return {
    month: navigation.month,
    selected,
    moves: moves.reverse(),
    starts: starts?.size ? [...starts] : undefined,
    groups,
    undo,
    undoStarts,
  };
}

const validMonth = (m: string) => typeof m === "string" && validDate(m + "-01");

// A blank string is an explicit request to leave placement disabled. Only
// batch leaders and standalone, assigned tasks can own a pending start.
function readStarts(
  entries: unknown,
  project: Draft["project"],
  later?: AssignmentHints["starts"],
) {
  if (!Array.isArray(entries) || !entries.length) return later;
  const followers = new Set(
    project.studio?.batches.flatMap((ids) => ids.slice(1)),
  );
  const starts = new Map(later);
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const [id, value] = entry;
    if (typeof id !== "string") continue;
    if (value === null) starts.delete(id);
    else if (typeof value === "string") {
      if (!value || validDate(value)) starts.set(id, value);
      // Older tabs stored the native date field verbatim, including years
      // outside the supported range. Dropping the key enables a default.
      else if (/^(?!20\d\d-)\d{4,}-\d\d-\d\d$/.test(value)) starts.set(id, "");
    }
  }
  const pending = new Map<string, string>();
  for (const { tasks } of containers(project)) {
    for (const { id, start, owner, mode } of tasks) {
      const value = starts.get(id);
      if (value !== undefined && owner && !start && !mode && !followers.has(id))
        pending.set(id, value);
    }
  }
  return pending.size ? pending : undefined;
}

function readHints(
  hints: ReturnType<typeof packHints>,
  draft: Draft,
  past: (Draft & AssignmentHints)[],
  offset = 0,
): Partial<SessionHints> {
  if (!hints || !validMonth(hints.month)) return {};
  const navigation = { month: hints.month };
  let placement: Placement | undefined;
  if (Array.isArray(hints.moves)) {
    for (const move of hints.moves) {
      const { id, month, step, span, intermediate, priorProject } = move ?? {};
      const command = Number.isSafeInteger(step)
        ? draft.actions[step - offset - 1]
        : undefined;
      if (
        !validMonth(month) ||
        typeof id !== "string" ||
        !id ||
        (priorProject !== undefined &&
          (step !== 0 || priorProject !== draft.project.id)) ||
        (step === 0
          ? !!placement?.step ||
            (priorProject === undefined &&
              !draft.project.studio?.order.includes(id))
          : command?.kind !== "move" ||
            step <= (placement?.step || offset) ||
            !command.ids.includes(id)) ||
        (intermediate !== undefined && (step !== 0 || intermediate !== true)) ||
        (span !== undefined &&
          (typeof span?.start !== "string" ||
            typeof span.end !== "string" ||
            !validDate(span.start) ||
            !validDate(span.end) ||
            span.end < span.start))
      ) {
        placement = undefined;
        break;
      }
      placement = {
        id,
        month,
        step,
        navigation,
        previous: placement,
        span: span && { start: span.start, end: span.end },
        ...(intermediate && { intermediate }),
      };
    }
  }
  const windows = new Map<string, Month>();
  const origins = new Map<number, Month>();
  if (Array.isArray(hints.groups)) {
    for (const [n, group] of hints.groups.entries()) {
      if (!validMonth(group?.month) || !Array.isArray(group.ids)) continue;
      const origin = { month: group.month };
      origins.set(n, origin);
      for (const id of group.ids)
        if (typeof id === "string") windows.set(id, origin);
    }
  }
  const startMonths = assignmentWindows(windows, draft.project);
  const starts = readStarts(hints.starts, draft.project);
  let laterStarts = starts;
  let previous = startMonths;
  for (let i = past.length - 1; i >= 0; i--) {
    const snapshot = past[i];
    const step = snapshot.actions.length;
    laterStarts = readStarts(
      hints.undoStarts?.[step],
      snapshot.project,
      laterStarts,
    );
    snapshot.starts = laterStarts;
    const changes = hints.undo?.[step];
    const cmd = draft.actions[step];
    if (
      Array.isArray(changes) &&
      (cmd.kind === "assign" || cmd.kind === "release")
    ) {
      const before = new Map(previous);
      for (const delta of changes) {
        if (!Array.isArray(delta) || !Number.isInteger(delta[0])) continue;
        const [n, group] = delta;
        const id = cmd.ids[n];
        if (!id) continue;
        const origin = origins.get(group);
        if (origin) before.set(id, origin);
        else if (group === -1) before.delete(id);
      }
      previous = assignmentWindows(before, snapshot.project);
    }
    snapshot.startMonths = previous;
  }
  return {
    navigation,
    selected: typeof hints.selected === "string" ? hints.selected : undefined,
    placement,
    starts,
    startMonths: startMonths.size ? startMonths : undefined,
  };
}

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
    sessionStorage.removeItem(hintsKey(key));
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
function packAttempt(
  actions: Command[],
  attempt: Attempt,
  encode: (command: Command) => string,
): PackedAttempt {
  const { actions: sent, ...receipt } = attempt;
  let prefix = 0;
  while (prefix < actions.length && prefix < sent.length) {
    const a = actions[prefix],
      b = sent[prefix];
    if (a !== b && encode(a) !== encode(b)) break;
    prefix++;
  }
  return { ...receipt, prefix, tail: sent.slice(prefix) };
}

// Undo can remove a large command from the live prefix while several
// submitted branches still share it. Pool only the detached commands.
function packAttempts(actions: Command[], attempts: Attempt[]) {
  if (!attempts.length) return { format: 1 };
  if (!actions.length && attempts.length === 1) return { format: 1, attempts };
  // Restored attempts share commands, but replay rebuilds the live ones.
  // Reuse their exact JSON only within this write, including pooled tails.
  const encoded = new Map<Command, string>();
  function encode(command: Command) {
    if (attempts.length === 1) return JSON.stringify(command);
    const cached = encoded.get(command);
    if (cached !== undefined) return cached;
    const value = JSON.stringify(command);
    encoded.set(command, value);
    return value;
  }
  const packed = attempts.map((a) => packAttempt(actions, a, encode));
  if (packed.filter((a) => a.tail.length).length < 2)
    return { format: 2, attempts: packed };
  const pool: Command[] = [];
  const indices = new Map<string, number>();
  function index(command: Command) {
    const key = encode(command);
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

function latestHints(
  key: string,
  token: string,
  original: ReturnType<typeof packHints>,
) {
  if (token) {
    try {
      const newer = JSON.parse(sessionStorage.getItem(hintsKey(key)) || "null");
      if (newer?.token === token && validMonth(newer.hints?.month))
        return newer.hints;
    } catch {
      // A damaged optional hint must not discard commands or pending writes.
    }
  }
  return original;
}

// Format 4 requires both records. In particular, an old client or a missing
// cursor must never interpret the entire redo tail as the active draft.
function activePrefix(
  key: string,
  log: {
    hintToken: string;
    commands: Command[];
    revision: number;
    day: string;
    stepOffset?: number;
  },
) {
  const cursor = JSON.parse(sessionStorage.getItem(hintsKey(key)) || "null");
  if (
    !log.hintToken ||
    typeof log.hintToken !== "string" ||
    cursor?.token !== log.hintToken ||
    !Array.isArray(log.commands) ||
    !fitsStorage(log.commands) ||
    !Number.isInteger(cursor.count) ||
    cursor.count < 1 ||
    cursor.count > log.commands.length ||
    !Number.isInteger(cursor.undoFrom) ||
    cursor.undoFrom < Math.max(0, log.commands.length - STUDIO_UNDO_LIMIT) ||
    cursor.undoFrom > cursor.count ||
    !validMonth(cursor.hints?.month)
  )
    return;
  return {
    format: 1,
    revision: log.revision,
    day: log.day,
    stepOffset: log.stepOffset,
    hintToken: log.hintToken,
    actions: log.commands.slice(0, cursor.count),
    undoFrom: cursor.undoFrom,
    hints: cursor.hints,
  };
}

export function readDraft(key: string, base: Base, log?: DraftLog): SavedDraft {
  if (log) log.saved = undefined;
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) || "null");
    const cursor = stored?.format === 4;
    const item = cursor ? activePrefix(key, stored) : stored;
    if (
      (item?.format === 1 ||
        item?.format === 2 ||
        (item?.format === 3 && Array.isArray(item.pool))) &&
      item.revision === base.revision &&
      item.day === base.day &&
      Array.isArray(item.actions) &&
      fitsStorage(item.actions)
    ) {
      const past: (Draft & AssignmentHints)[] = [];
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
      // Replaying the log alone cannot restore expired local inputs.
      if (
        Number.isSafeInteger(item.undoFrom) &&
        item.undoFrom > 0 &&
        item.undoFrom <= draft.actions.length
      ) {
        while (past.length && past[0].actions.length < item.undoFrom)
          past.shift();
      }
      const token = typeof item.hintToken === "string" ? item.hintToken : "";
      const hints = readHints(
        cursor ? item.hints : latestHints(key, token, item.hints),
        draft,
        past,
        offset.stepOffset,
      );
      // A legacy replay may have dropped no-op steps. Only reuse a log
      // whose offsets still correspond to the mounted undo stack.
      if (log && token && draft.actions.length === item.actions.length)
        log.saved = {
          key,
          token,
          base,
          actions: draft.actions,
          commands: cursor ? draft.actions : undefined,
          attempts,
          offset: offset.stepOffset ?? 0,
        };
      return {
        ...draft,
        ...offset,
        ...hints,
        past: past.map((snapshot) => ({
          ...snapshot,
          ...offset,
          placement: placementAt(
            hints.placement,
            (offset.stepOffset ?? 0) + snapshot.actions.length,
          ),
        })),
        attempts,
      };
    }
  } catch {
    /* A malformed or obsolete local draft cannot replace a saved plan. */
  }
  return replay(base, []);
}
function updateLog(
  saved: NonNullable<DraftLog["saved"]>,
  actions: Command[],
  hints: ReturnType<typeof packHints>,
  undoFrom: number,
) {
  const { key, base, offset } = saved;
  const raw = sessionStorage.getItem(key);
  if (!raw?.startsWith(`{"hintToken":${JSON.stringify(saved.token)},`))
    return false;
  let { commands, token } = saved;
  if (saved.actions !== actions) {
    const source = commands ?? saved.actions;
    if (
      saved.attempts.length ||
      (!commands && raw.length < CURSOR_THRESHOLD) ||
      Math.abs(actions.length - saved.actions.length) !== 1 ||
      actions.length > source.length ||
      !actions.every((action, i) => action === source[i])
    )
      return false;
    if (!commands) {
      // Convert in place once. Never require enough quota for two full logs.
      commands = source;
      token = uid();
      sessionStorage.setItem(
        key,
        JSON.stringify({
          hintToken: token,
          format: 4,
          revision: base.revision,
          day: base.day,
          ...numbering(offset),
          commands,
        }),
      );
    }
  }
  sessionStorage.setItem(
    hintsKey(key),
    JSON.stringify({
      token,
      ...(commands && {
        count: actions.length,
        undoFrom: Math.max(undoFrom, commands.length - STUDIO_UNDO_LIMIT),
      }),
      hints,
    }),
  );
  return { ...saved, token, commands, actions };
}

export function remember(
  key: string,
  base: Base,
  actions: Command[],
  attempts: Attempt[] = [],
  stepOffset?: number,
  hints?: HintSource,
  log?: DraftLog,
  partial = false,
) {
  const saved = log?.saved;
  if (log) log.saved = undefined;
  try {
    const fits = fitsStorage(actions, attempts);
    if ((!actions.length && !attempts.length) || !fits) {
      forgetDraft(key);
      return fits;
    }
    const packed = hints && packHints(hints, base.pid, actions, stepOffset);
    const offset = stepOffset ?? 0;
    const first = hints?.past?.[0];
    const undoFrom = first
      ? Math.max(
          0,
          Math.min(
            actions.length,
            (first.stepOffset ?? 0) + first.actions.length - offset,
          ),
        )
      : hints?.past
        ? actions.length
        : 0;
    if (
      partial &&
      packed &&
      log &&
      saved?.key === key &&
      saved.base === base &&
      saved.attempts === attempts &&
      saved.offset === offset
    ) {
      try {
        const updated = updateLog(saved, actions, packed, undoFrom);
        if (updated) {
          log.saved = updated;
          return true;
        }
      } catch {
        // Near quota, a single combined record may still fit.
      }
    }
    // Browsers on a plain HTTP host may not provide randomUUID. They can
    // still store the entire draft in the original single-record format.
    const token =
      log && packed && typeof globalThis.crypto?.randomUUID === "function"
        ? uid()
        : undefined;
    const text = JSON.stringify({
      // Keep this first for the short prefix check above.
      hintToken: token,
      ...packAttempts(actions, attempts),
      revision: base.revision,
      day: base.day,
      actions,
      ...(undoFrom > 0 && { undoFrom }),
      ...numbering(stepOffset),
      hints: packed,
    });
    sessionStorage.removeItem(hintsKey(key));
    sessionStorage.setItem(key, text);
    if (log && token)
      log.saved = { key, token, base, actions, attempts, offset };
    return true;
  } catch {
    // Quota errors leave the previous value intact. Never offer a partial replay.
    forgetDraft(key);
    return false;
  }
}
