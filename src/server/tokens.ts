import { type User } from "../domain/plan.ts";
import { uid } from "../runtime.ts";
import type { Store } from "./service.ts";
import { check } from "./validate.ts";
export async function fingerprint(key: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key),
  );
  return Array.from(new Uint8Array(digest), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
export async function resolveToken(db: Store, key: string) {
  const row = await db.one<{ value: string }>(
    "SELECT value FROM security WHERE id=? AND expiry>?",
    "pat-" + (await fingerprint(key)),
    Date.now(),
  );
  check(row, "Token 无效、已撤销或已过期", 401);
  return JSON.parse(row.value) as { user: User; scope: string; name: string };
}
export async function tokens(
  db: Store,
  user: User,
  b: Record<string, unknown>,
  admin: boolean,
) {
  if (b.op === "mint") {
    check(
      typeof b.scope === "string" &&
        ["read", "write", "admin"].includes(b.scope) &&
        typeof b.name === "string" &&
        b.name.trim() &&
        b.name.length <= 60,
      "请填写用途并选择权限",
    );
    check(b.scope !== "admin" || admin, "管理员授权已失效", 403);
    check(
      typeof b.days === "number" && [1, 7, 30, 90].includes(b.days),
      "无效的有效期",
    );
    const key = "sx_" + uid().replaceAll("-", "") + uid().replaceAll("-", "");
    const id = "pat-" + (await fingerprint(key));
    const value = JSON.stringify({ user, scope: b.scope, name: b.name.trim() });
    const expiry = Date.now() + b.days * 86400000;
    await db.write("INSERT INTO security VALUES (?,?,?)", id, value, expiry);
    return { key, expiry };
  }
  if (b.op === "revoke") {
    check(typeof b.id === "string" && b.id.startsWith("pat-"), "编号错误");
    await db.write(
      "DELETE FROM security WHERE id=? AND json_extract(value,'$.user.id')=?",
      b.id,
      user.id,
    );
  }
  const rows = await db.all<{ id: string; value: string; expiry: number }>(
    "SELECT * FROM security WHERE id LIKE 'pat-%' AND json_extract(value,'$.user.id')=? ORDER BY expiry DESC",
    user.id,
  );
  return {
    tokens: rows.map((r) => ({
      id: r.id,
      expiry: r.expiry,
      name: JSON.parse(r.value).name,
      scope: JSON.parse(r.value).scope,
    })),
  };
}
