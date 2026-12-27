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

// Existing rows carry the number of historical records they represent.
// Keys follow the same object through an in-memory task transfer. New rows
// appended by the current request have no key and count as one.
export type LedgerSummary = {
  me: Member;
  person?: string;
  readOnly: boolean;
  counts: Map<WorkEvent, number>;
};

const actorFilter =
  " AND json_extract(payload,'$.account')=? AND json_extract(payload,'$.person')=?";

// Unary + drops the TEXT column affinity on the outer key, matching the
// json_extract expression index. Without it SQLite scans the entire group.
function recentByTask(personal: boolean) {
  const actor = personal ? actorFilter : "";
  return `SELECT recent.value AS seq
     FROM (SELECT DISTINCT project,task FROM work_heads WHERE team=?
           AND (?=1 OR project IN (SELECT value FROM json_each(?))) ${personal ? "=0 AND account=? AND person=?" : ""}) AS h
     JOIN json_each((
       SELECT json_group_array(seq) FROM (
         SELECT seq FROM work_events
         WHERE team=? AND json_type(payload,'$.archived') IS NULL
           AND json_extract(payload,'$.project')=+h.project
           AND json_extract(payload,'$.task')=+h.task${actor}
         ORDER BY seq DESC LIMIT ?
       )
     )) AS recent`;
}

// Read the current accounting facts and latest actions, plus at most one
// page of visible history per task. Include the first posting for each daily
// value to preserve map insertion order. A hidden correction must still
// supersede earlier visible postings before server-side permission filtering.
function compactQuery(group: string, summary: LedgerSummary) {
  const { me, person } = summary;
  const projects = JSON.stringify(me.projects);
  const own = !!person && !me.manager;
  const args = [group, Number(me.manager), projects];
  // Pure reads need no facts about other members' work. Write validation
  // still needs the last global transition even after a task is reassigned.
  const restricted = summary.readOnly && !me.manager;
  const scope = restricted
    ? " AND (project IN (SELECT value FROM json_each(?)) OR (?=1 AND person=?))"
    : "";
  const heads = restricted
    ? [group, projects, Number(!!person), person ?? ""]
    : [group];
  return {
    sql: `WITH wanted AS (
      SELECT seq FROM work_heads WHERE team=?${scope}
      UNION SELECT first_seq FROM work_heads WHERE team=?${scope} AND stage<>''
      UNION ${recentByTask(false)}
      ${own ? "UNION " + recentByTask(true) : ""}
    )`,
    args: [
      ...heads,
      ...heads,
      ...args,
      group,
      workHistoryPageSize,
      ...(own
        ? [...args, me.id, person, group, me.id, person, workHistoryPageSize]
        : []),
    ],
  };
}

const fromPage = `
    SELECT page.seq,e.payload,coalesce(h.n,0) AS weight FROM teams t
    LEFT JOIN page ON 1
    LEFT JOIN work_events e ON e.team=t.id AND e.seq=page.seq
    LEFT JOIN work_heads h ON h.team=t.id AND h.seq=page.seq
    WHERE ${sameVersion} ORDER BY page.seq`;

export async function readLedger(
  db: Store,
  group: string,
  { revision, generation }: LedgerVersion,
  summary?: LedgerSummary,
) {
  let compact = summary && compactQuery(group, summary);
  const records: ReturnType<typeof parseEvent>[] = [];
  let cursor = -1;
  let pending: { ids: string | null }[] | undefined;
  let index = 0;
  for (;;) {
    // Only a multi-page result needs a directory. Resolve the remaining
    // ids once, with bounded JSON arrays. Every payload read, including
    // reads from this directory, still revalidates authorization.
    if (compact && cursor >= 0 && !pending) {
      // Without corrections each active event is its own head. Continue
      // directly from the last sequence, but never bypass a restricted read.
      if (
        summary &&
        (!summary.readOnly || summary.me.manager) &&
        !(await db.one(
          "SELECT 1 FROM work_heads WHERE team=? AND n>1 LIMIT 1",
          group,
        ))
      ) {
        summary = undefined;
        compact = undefined;
        continue;
      }
      pending = await db.all<{ ids: string | null }>(
        compact.sql +
          `, ordered AS (
          SELECT seq, CAST((row_number() OVER (ORDER BY seq)-1)/? AS INTEGER) AS part
          FROM wanted WHERE seq>?
        ), remaining AS (
          SELECT part,json_group_array(seq) ids FROM ordered GROUP BY part
        )
        SELECT remaining.ids FROM teams t LEFT JOIN remaining ON 1 WHERE ${sameVersion} ORDER BY remaining.part`,
        ...compact.args,
        pageSize,
        cursor,
        group,
        revision,
        generation,
      );
      check(pending.length, stale, 409);
    }
    const ids = pending?.[index++]?.ids;
    if (pending && !ids) return records;
    // LEFT JOIN distinguishes a valid empty page from stale authorization.
    // Check site generation as a reset can reuse the same group and revision.
    const page = await db.all<{
      seq: number | null;
      payload: string | null;
      weight: number;
    }>(
      compact
        ? (ids
            ? "WITH page AS (SELECT value seq FROM json_each(?))"
            : compact.sql +
              ", page AS (SELECT seq FROM wanted ORDER BY seq LIMIT ?)") +
            fromPage
        : `SELECT e.seq, e.payload FROM teams t
       LEFT JOIN work_events e ON e.team=t.id AND e.seq>?
         AND json_type(e.payload,'$.archived') IS NULL
       WHERE ${sameVersion}
       ORDER BY e.seq LIMIT ?`,
      ...(compact
        ? [
            ...(ids ? [ids] : [...compact.args, pageSize]),
            group,
            revision,
            generation,
          ]
        : [cursor, group, revision, generation, pageSize]),
    );
    check(page.length, stale, 409);
    for (const { seq, payload, weight } of page) {
      if (seq === null) return records;
      check(payload && seq > cursor, "台账记录异常，请核对数据库及备份", 409);
      const record = parseEvent(payload);
      summary?.counts.set(record, weight);
      records.push(record);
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
        ${editor ? "" : actorFilter}
      ORDER BY seq DESC LIMIT ? OFFSET ?
    )
    SELECT page.payload FROM teams t LEFT JOIN page ON 1
    WHERE ${sameVersion} ORDER BY page.seq DESC`,
    group,
    project,
    task,
    ...(editor ? [] : [me.id, person ?? ""]),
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
