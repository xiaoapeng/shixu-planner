import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
export const teams = sqliteTable("teams", {
  id: text().primaryKey(),
  name: text().notNull().unique(),
  revision: integer().notNull(),
  data: text().notNull(),
  members: text().notNull(),
  history: text().notNull(),
});
export const security = sqliteTable("security", {
  id: text().primaryKey(),
  value: text().notNull(),
  expiry: integer().notNull(),
});
