import type { Store } from "./service.ts";

export function d1Store(db: D1Database): Store {
  return {
    snapshotScope: db,
    one: <T>(s: string, ...p: (string | number)[]) =>
      db
        .prepare(s)
        .bind(...p)
        .first<T>(),
    all: async <T>(s: string, ...p: (string | number)[]) =>
      (
        await db
          .prepare(s)
          .bind(...p)
          .all<T>()
      ).results,
    write: async (s, ...p) =>
      (
        await db
          .prepare(s)
          .bind(...p)
          .run()
      ).meta.changes,
  };
}
