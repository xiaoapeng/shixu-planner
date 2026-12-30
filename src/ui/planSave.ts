import { containers, type Data, type State } from "../domain/plan.ts";
import { textPrefix } from "../domain/names.ts";
import { readPlanForSave } from "./api.ts";

// Apply exactly the dates approved in the impact dialog. A lost receipt
// must be checked against that selection, not a new scheduling calculation.
export function applyReviewedCascade(
  data: Data,
  selection: ReadonlyMap<string, string>,
  action: string,
) {
  for (const project of data.projects)
    for (const f of containers(project))
      for (const task of f.tasks) {
        const start = selection.get(task.id);
        if (start) task.start = start;
      }
  return "联动顺延 " + selection.size + " 项 · " + action;
}

// The server orders object fields by schema and trims labels. Array order,
// node IDs, Markdown whitespace and all allocation values must match exactly.
function comparable(data: Data) {
  return JSON.stringify(data, function (key, value) {
    if (
      typeof value === "string" &&
      (key === "name" ||
        key === "kind" ||
        (key === "role" && !("windows" in this)))
    )
      return value.trim();
    if (!value || typeof value !== "object" || Array.isArray(value))
      return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, value[k]]),
    );
  });
}

function matchesReceipt(
  before: State,
  after: State,
  action: string,
  writeId: string,
) {
  return (
    !!writeId &&
    after.confirmedWrite === writeId &&
    after.id === before.id &&
    after.me.id === before.me.id &&
    after.revision === before.revision + 1 &&
    after.history[0]?.action === textPrefix(action.trim(), 100)
  );
}

export function matchesSave(
  before: State,
  after: State,
  data: Data,
  action: string,
  writeId: string,
) {
  return (
    matchesReceipt(before, after, action, writeId) &&
    comparable(after.data) === comparable(data)
  );
}

// Retries share one immutable base. Keep only the changed span of the
// canonical JSON per attempt. Its position, removed length and replacement
// uniquely determine the entire result, including empty edits.
function changeSpan(base: string, next: string) {
  let start = 0,
    end = 0;
  const limit = Math.min(base.length, next.length);
  while (start < limit && base[start] === next[start]) start++;
  while (end < limit - start && base.at(-1 - end) === next.at(-1 - end)) end++;
  return JSON.stringify([
    start,
    base.length - start - end,
    next.slice(start, next.length - end),
  ]);
}

export function pendingSaveMatcher(
  before: State,
  data: Data,
  action: string,
  writeId: string,
) {
  const expected = changeSpan(comparable(before.data), comparable(data));
  return (latest: State) =>
    matchesReceipt(before, latest, action, writeId) &&
    changeSpan(comparable(before.data), comparable(latest.data)) === expected;
}

export class UnconfirmedSave extends Error {
  readonly latest?: State;
  constructor(message: string, latest?: State) {
    super(message);
    this.latest = latest;
  }
}

function isPlan(value: State, group: string) {
  return (
    value?.id === group &&
    !!value.me?.id &&
    Number.isSafeInteger(value.revision) &&
    Array.isArray(value.data?.projects) &&
    Array.isArray(value.data?.people) &&
    !!value.data.calendar &&
    Array.isArray(value.history)
  );
}

export async function readForConfirmation(before: State) {
  const latest = await readPlanForSave(before.id).catch(() => undefined);
  if (
    !latest ||
    !isPlan(latest, before.id) ||
    latest.revision < before.revision
  )
    throw new UnconfirmedSave(
      "暂时无法确认保存结果。请保留当前页面，连接恢复后核对最新计划。",
    );
  // Multiple outstanding attempts may all reference this revision. Share
  // identical payloads, but keep the fresh identity, rights and receipt.
  if (latest.revision === before.revision && latest.me.id === before.me.id) {
    if (JSON.stringify(latest.data) === JSON.stringify(before.data))
      latest.data = before.data;
    if (
      latest.baselines &&
      JSON.stringify(latest.baselines) === JSON.stringify(before.baselines)
    )
      latest.baselines = before.baselines;
    if (
      latest.work &&
      JSON.stringify(latest.work) === JSON.stringify(before.work)
    )
      latest.work = before.work;
  }
  return latest;
}

// Only the write's response can be ambiguous. Local validation failures
// and explicit rejections must go through the ordinary error path.
export async function confirmPlanWrite(
  request: Promise<State>,
  before: State,
  data: Data,
  action: string,
  writeId: string,
) {
  try {
    const response = await request;
    if (
      isPlan(response, before.id) &&
      response.me.id === before.me.id &&
      response.revision === before.revision + 1
    )
      return response;
  } catch (error) {
    if (
      error instanceof Error &&
      "status" in error &&
      Number(error.status) >= 400 &&
      Number(error.status) < 500
    )
      throw error;
  }
  const latest = await readForConfirmation(before);
  if (matchesSave(before, latest, data, action, writeId)) return latest;
  throw new UnconfirmedSave(
    latest.revision === before.revision && latest.me.id === before.me.id
      ? "尚未确认保存，工作组版本未变化。请核对后重试。"
      : "未能确认本次保存，工作组已更新。请先核对最新内容。",
    latest,
  );
}
