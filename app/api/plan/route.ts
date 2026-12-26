import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import { endpoint, type Store } from "../../../src/server/service";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const user = await getChatGPTUser();
  const identity = user
    ? { id: user.userId, name: user.displayName }
    : process.env.NODE_ENV === "development"
      ? { id: "local", name: "体验用户" }
      : null;
  const db = env.DB!;
  const store: Store = {
    one: (s, ...p) =>
      db
        .prepare(s)
        .bind(...p)
        .first(),
    all: async (s, ...p) =>
      (
        await db
          .prepare(s)
          .bind(...p)
          .all()
      ).results,
    write: async (s, ...p) =>
      (
        await db
          .prepare(s)
          .bind(...p)
          .run()
      ).meta.changes,
  };
  return endpoint(request, store, identity);
}
