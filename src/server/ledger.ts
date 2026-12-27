import { workHistoryPageSize, type WorkEvent } from "../domain/execution.ts";
import type { Member } from "../domain/plan.ts";
import type { Store } from "./service.ts";
import { parseEvent } from "./execution.ts";
import { check } from "./validate.ts";

// Keep every correction in insertion order. A timestamp is not a cursor:
// one plan change can create several facts in the same millisecond.
const pageSize = 1024;
type LedgerVersion = { revision: number; generation: string };
const stale = "工作组已更新，请刷新后核对投入记录";
const sameVersion = `t.id=? AND t.revision=? AND
  coalesce((SELECT value FROM security WHERE id='site-generation'),'')=?`;

export async function readLedger(
  db: Store,
  group: string,
  { revision, generation }: LedgerVersion,
) {
  const records: ReturnType<typeof parseEvent>[] = [];
  let cursor = -1;
  for (;;) {
    // LEFT JOIN distinguishes a valid empty page from stale authorization.
    // Check site generation as a reset can reuse the same group and revision.
    const page = await db.all<{ seq: number | null; payload: string | null }>(
      `SELECT e.seq, e.payload FROM teams t
       LEFT JOIN work_events e ON e.team=t.id AND e.seq>?
         AND json_type(e.payload,'$.archived') IS NULL
       WHERE ${sameVersion}
       ORDER BY e.seq LIMIT ?`,
      cursor,
      group,
      revision,
      generation,
      pageSize,
    );
    check(page.length, stale, 409);
    for (const { seq, payload } of page) {
      if (seq === null) return records;
      check(payload && seq > cursor, "台账记录异常，请核对数据库及备份", 409);
      records.push(parseEvent(payload));
      cursor = seq;
    }
    if (page.length < pageSize) return records;
  }
}

export type LedgerMove = { project: string; task: string; to: string };

// Page only rows visible to this actor. Filtering before OFFSET keeps hidden
// or archived entries from changing the number of pages seen by a contributor.
export async function readHistoryPage(
  db: Store,
  group: string,
  { revision, generation }: LedgerVersion,
  me: Member,
  person: string | undefined,
  b: Record<string, unknown>,
) {
  const { project, task, offset } = b;
  check(
    typeof project === "string" &&
      project &&
      typeof task === "string" &&
      task &&
      typeof offset === "number" &&
      Number.isSafeInteger(offset) &&
      offset >= 0,
    "请核对任务和历史记录位置",
  );
  const editor = me.manager || me.projects.includes(project);
  check(editor || person, "仅限本人或项目编辑者查看", 403);
  const rows = await db.all<{ payload: string | null }>(
    `WITH page AS (
      SELECT seq,payload FROM work_events
      WHERE team=? AND json_type(payload,'$.archived') IS NULL
        AND json_extract(payload,'$.project')=? AND json_extract(payload,'$.task')=?
        AND (?=1 OR (json_extract(payload,'$.account')=? AND json_extract(payload,'$.person')=?))
      ORDER BY seq DESC LIMIT ? OFFSET ?
    )
    SELECT page.payload FROM teams t LEFT JOIN page ON 1
    WHERE ${sameVersion} ORDER BY page.seq DESC`,
    group,
    project,
    task,
    Number(editor),
    me.id,
    person ?? "",
    workHistoryPageSize,
    offset,
    group,
    revision,
    generation,
  );
  check(rows.length, stale, 409);
  const events: WorkEvent[] = [];
  for (const row of rows) {
    if (row.payload === null) continue;
    const { account, archived, ...event } = parseEvent(row.payload);
    check(
      !archived &&
        event.project === project &&
        event.task === task &&
        (editor || (account === me.id && event.person === person)),
      stale,
      409,
    );
    events.push(event);
  }
  return { events };
}
