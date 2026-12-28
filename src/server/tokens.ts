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
  const personal = key.startsWith("sx_member_");
  const row = await db.one<{ value: string }>(
    "SELECT value FROM security WHERE id=? AND expiry>?",
    (personal ? "member-pat-" : "pat-") + (await fingerprint(key)),
    Date.now(),
  );
  check(row, "Token 无效、已撤销或已过期", 401);
  const value = JSON.parse(row.value) as {
    user: User;
    scope: string;
    name: string;
  };
  return { ...value, personal };
}
export async function tokens(
  db: Store,
  user: User,
  b: Record<string, unknown>,
  admin: boolean,
  memberSession?: string,
) {
  check(
    b.viewer === undefined || b.viewer === user.id,
    "登录账号已切换，请刷新后再管理个人 Token",
    409,
  );
  // Separate keys prevent older standalone processes from accepting member
  // credentials with the hosted self-join policy during an upgrade.
  const prefix = memberSession ? "member-pat-" : "pat-";
  const guard = memberSession
    ? " AND EXISTS(SELECT 1 FROM security WHERE id=? AND expiry>? AND json_extract(value,'$.id')=?)"
    : "";
  const sessionArgs = () =>
    memberSession ? [memberSession, Date.now(), user.id] : [];
  if (b.op === "mint") {
    check(
      typeof b.scope === "string" &&
        ["read", "write", "admin"].includes(b.scope) &&
        typeof b.name === "string" &&
        b.name.trim() &&
        b.name.length <= 60,
      "请填写用途并选择权限",
    );
    check(
      b.scope !== "admin" || (admin && !memberSession),
      "仅站点管理员可创建管理员 Token",
      403,
    );
    check(
      typeof b.days === "number" && [1, 7, 30, 90].includes(b.days),
      "无效的有效期",
    );
    const key =
      (memberSession ? "sx_member_" : "sx_") +
      uid().replaceAll("-", "") +
      uid().replaceAll("-", "");
    const id = prefix + (await fingerprint(key));
    const value = JSON.stringify({ user, scope: b.scope, name: b.name.trim() });
    const expiry = Date.now() + b.days * 86400000;
    check(
      await db.write(
        "INSERT INTO security SELECT ?,?,? WHERE 1" + guard,
        id,
        value,
        expiry,
        ...sessionArgs(),
      ),
      "会话已失效，请重新登录",
      401,
    );
    return { key, expiry };
  }
  if (b.op === "revoke") {
    check(typeof b.id === "string" && b.id.startsWith(prefix), "编号错误");
    await db.write(
      "DELETE FROM security WHERE id=? AND json_extract(value,'$.user.id')=?" +
        guard,
      b.id,
      user.id,
      ...sessionArgs(),
    );
  }
  const rows = await db.all<{ id: string; value: string; expiry: number }>(
    "SELECT * FROM security WHERE id LIKE ? AND json_extract(value,'$.user.id')=?" +
      guard +
      " ORDER BY expiry DESC",
    prefix + "%",
    user.id,
    ...sessionArgs(),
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
