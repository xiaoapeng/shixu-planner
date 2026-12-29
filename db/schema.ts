import { sql } from "drizzle-orm";
import {
  index,
  sqliteTable,
  text,
  integer,
  primaryKey,
} from "drizzle-orm/sqlite-core";
export const teams = sqliteTable("teams", {
  id: text().primaryKey(),
  name: text().notNull().unique(),
  revision: integer().notNull(),
  data: text().notNull(),
  members: text().notNull(),
  history: text().notNull(),
  work: text().notNull().default("{}"),
  // Consumed and cleared by the trigger in the same optimistic team update.
  work_delta: text(),
});
// 0004 also indexes the JSON project/task expressions for history pagination.
export const workEvents = sqliteTable(
  "work_events",
  {
    team: text()
      .notNull()
      .references(() => teams.id),
    seq: integer().notNull(),
    payload: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.team, table.seq] }),
    index("work_events_active")
      .on(table.team, table.seq)
      .where(sql`json_type(${table.payload}, '$.archived') IS NULL`),
  ],
);
// A rebuildable index into work_events. Slot is the calendar day for
// effort, or the action name for non-effort workflow events.
export const workHeads = sqliteTable(
  "work_heads",
  {
    team: text()
      .notNull()
      .references(() => teams.id),
    project: text().notNull(),
    task: text().notNull(),
    person: text().notNull(),
    account: text().notNull(),
    stage: text().notNull(),
    slot: text().notNull(),
    n: integer().notNull(),
    first_seq: integer().notNull(),
    seq: integer().notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.team,
        t.project,
        t.task,
        t.person,
        t.account,
        t.stage,
        t.slot,
      ],
    }),
    index("work_heads_by_seq").on(t.team, t.seq),
  ],
);
export const security = sqliteTable("security", {
  id: text().primaryKey(),
  value: text().notNull(),
  expiry: integer().notNull(),
});
export const planVersions = sqliteTable(
  "plan_versions",
  {
    team: text()
      .notNull()
      .references(() => teams.id),
    revision: integer().notNull(),
    data: text().notNull(),
    by: text().notNull(),
    at: integer().notNull(),
    reason: text().notNull(),
  },
  (table) => [primaryKey({ columns: [table.team, table.revision] })],
);
export const firstBaselines = sqliteTable(
  "first_baselines",
  {
    team: text()
      .notNull()
      .references(() => teams.id),
    node: text().notNull(),
    revision: integer().notNull(),
    baseline: text().notNull(),
  },
  (table) => [primaryKey({ columns: [table.team, table.node] })],
);

// Historical work numbers are reserved even before a baseline is selected.
// Migration 0007 replaces only the insert trigger. Materialize each project
// once per new snapshot, preserving the 0006 rows and composite key.
export const workIdentities = sqliteTable(
  "work_identities",
  {
    team: text()
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    project: text().notNull(),
    node: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.team, t.project, t.node] })],
);
