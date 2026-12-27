import { randomBytes, randomUUID } from "node:crypto";
import { fingerprint } from "../src/server/tokens.ts";
import { check } from "../src/server/validate.ts";
import {
  encodeAdminPassword,
  verifyAdminPassword,
  matchesAdminPassword,
} from "../src/server/service.ts";
import { owner } from "./factory.mjs";

const read = "SELECT value FROM security WHERE id='admin-recovery'";
const invalid = "恢复码无效或已失效";
const stale = "恢复码已变更，请重新打开后核对";
const adminRecord = "SELECT value FROM security WHERE id='password'";
function record(sql, digest) {
  // Keep a version after revocation so an old 'disabled' screen cannot issue a new code.
  sql
    .prepare("INSERT OR REPLACE INTO security VALUES ('admin-recovery',?,0)")
    .run(JSON.stringify({ version: randomUUID(), digest }));
}
export function revokeRecovery(sql) {
  if (sql.prepare(read).get()) record(sql, null);
}
export async function manageRecovery(
  db,
  sid,
  session,
  { mode, password, version },
) {
  const row = await db.one(read);
  const state = row ? JSON.parse(row.value) : { version: "initial" };
  if (mode === "recoveryStatus")
    return { enabled: !!state.digest, version: state.version };
  const issue = mode === "issueRecovery";
  check(issue || mode === "revokeRecovery", "请求无效");
  check(state.version === version, stale, 409);
  check(issue || state.digest, "尚未启用恢复码");
  const current = await db.one(adminRecord);
  await verifyAdminPassword(db, owner.id, password, current, false, Date.now());
  const raw = issue ? randomBytes(20).toString("hex").toUpperCase() : null;
  const digest = raw ? await fingerprint(raw) : null;
  db.transaction((sql) => {
    check(
      sql
        .prepare("SELECT 1 FROM security WHERE id=? AND value=? AND expiry>?")
        .get(sid, session.value, Date.now()),
      "请重新登录",
      401,
    );
    check(sql.prepare(read).get()?.value === row?.value, stale, 409);
    record(sql, digest);
  });
  return raw ? { code: raw.match(/.{5}/g).join("-") } : { revoked: true };
}
export async function recoverAdmin(db, { code, next }) {
  check(typeof code === "string" && code.length <= 100, invalid);
  const raw = code.replace(/[\s-]/g, "").toUpperCase();
  check(/^[0-9A-F]{40}$/.test(raw), invalid);
  const digest = await fingerprint(raw);
  const row = await db.one(read);
  check(row && JSON.parse(row.value).digest === digest, invalid, 403);
  const current = await db.one(adminRecord);
  check(current, invalid, 403);
  check(
    next.replace(/[\s-]/g, "").toUpperCase() !== raw &&
      !(await matchesAdminPassword(next, current.value)),
    "新密码不能与旧密码或恢复码相同",
  );
  const value = await encodeAdminPassword(next);
  db.transaction((sql) => {
    check(sql.prepare(read).get()?.value === row.value, invalid, 409);
    check(
      sql
        .prepare("UPDATE security SET value=? WHERE id='password' AND value=?")
        .run(value, current.value).changes,
      invalid,
      409,
    );
    revokeRecovery(sql);
    sql
      .prepare("DELETE FROM security WHERE id LIKE 'session-%' AND value=?")
      .run(owner.id);
    sql
      .prepare(
        "DELETE FROM security WHERE CASE WHEN id LIKE 'pat-%' THEN json_extract(value,'$.user.id')=? ELSE 0 END",
      )
      .run(owner.id);
    sql.prepare("DELETE FROM security WHERE id=?").run("tries-" + owner.id);
  });
  return { changed: true };
}
