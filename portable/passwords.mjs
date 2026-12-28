// Only the portable adapter owns local account credentials.
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { memberHash, secret } from "../src/server/accounts.mjs";
import {
  encodeAdminPassword,
  verifyAdminPassword,
} from "../src/server/service.ts";
import { fingerprint } from "../src/server/tokens.ts";
import { check } from "../src/server/validate.ts";
import { manageRecovery, recoverAdmin, revokeRecovery } from "./recovery.mjs";
import { owner } from "./factory.mjs";

const stale = "密码已更新，请重新打开后再试";
const expired = "会话已失效，请重新登录";
const findSession = "SELECT value FROM security WHERE id=? AND expiry>?";
const findAccount =
  "SELECT id,value FROM security WHERE id LIKE 'account-%' AND json_extract(value,'$.user.id')=?";
const version = (account) => account.version ?? "initial";
export async function pendingChange(db, key) {
  return !!(
    key &&
    (await db.one(
      findSession,
      "change-session-" + (await fingerprint(key)),
      Date.now(),
    ))
  );
}
function validateNext({ next, repeat }) {
  check(
    typeof next === "string" &&
      next.trim() &&
      next.length >= 9 &&
      next.length <= 128,
    "新密码需 9–128 位，不能全为空格",
  );
  check(next === repeat, "两次输入的新密码不一致");
}
export async function passwordRequest(db, { admin, member }, form) {
  const { mode, password, next } = form;
  if (mode === "recoverAdmin") {
    validateNext(form);
    return recoverAdmin(db, form);
  }
  const recovery = [
    "recoveryStatus",
    "issueRecovery",
    "revokeRecovery",
  ].includes(mode);
  const reset = mode === "resetPassword",
    finish = mode === "finishPassword",
    list = mode === "passwordList";
  check(
    recovery || reset || finish || list || mode === "changePassword",
    "请求无效",
  );
  const isAdmin = !!admin && !finish;
  check(isAdmin || !recovery, "仅超级管理员可管理恢复码", 403);
  check(isAdmin || !(reset || list), "仅超级管理员可重置成员密码", 403);
  check(isAdmin || member, expired, 401);
  const sid = isAdmin
    ? "session-" + admin
    : (finish ? "change-session-" : "member-session-") +
      (await fingerprint(member));
  const session = await db.one(findSession, sid, Date.now());
  check(session && (!isAdmin || session.value === owner.id), expired, 401);
  if (recovery) return manageRecovery(db, sid, session, form);
  if (list) {
    const rows = await db.all(
      "SELECT value FROM security WHERE id LIKE 'account-%' ORDER BY id",
    );
    return {
      accounts: rows.map(({ value }) => {
        const a = JSON.parse(value);
        return { id: a.user.id, name: a.user.name, version: version(a) };
      }),
    };
  }
  if (!reset) {
    check(!Object.hasOwn(form, "id"), "只能修改自己的密码", 403);
    validateNext(form);
  }
  if (!finish)
    check(
      typeof password === "string" &&
        password.length >= 9 &&
        password.length <= 128,
      "请输入当前密码",
    );
  const user = isAdmin ? owner : JSON.parse(session.value);
  const target = reset ? form.id : user.id;
  const changeAdmin = isAdmin && !reset;
  if (!changeAdmin)
    check(
      typeof target === "string" && target.startsWith("member-"),
      "请选择成员账号",
    );
  const row = changeAdmin
    ? await db.one("SELECT id,value FROM security WHERE id='password'")
    : await db.one(findAccount, target);
  check(row, stale, 409);
  const account = changeAdmin ? null : JSON.parse(row.value);
  if (reset) check(form.version === version(account), stale, 409);
  if (isAdmin) {
    const current = changeAdmin
      ? row
      : await db.one("SELECT value FROM security WHERE id='password'");
    await verifyAdminPassword(
      db,
      owner.id,
      password,
      current,
      false,
      Date.now(),
    );
  } else {
    check(
      finish
        ? account.claimed && account.temporaryUntil > Date.now()
        : !account.temporaryUntil,
      expired,
      401,
    );
    const match = timingSafeEqual(
      await memberHash(finish ? next : password, account.salt),
      Buffer.from(account.hash, "hex"),
    );
    if (finish) check(!match, "请设置与临时密码不同的新密码");
    else check(match, "当前密码错误", 403);
  }
  if (!reset && !finish) check(password !== next, "新密码不能与当前密码相同");
  const temporary = reset ? randomBytes(12).toString("base64url") : null;
  const salt = secret();
  const hash = changeAdmin
    ? null
    : (await memberHash(temporary ?? next, salt)).toString("hex");
  const temporaryUntil = Date.now() + 15 * 60000;
  const value = changeAdmin
    ? await encodeAdminPassword(next)
    : JSON.stringify({
        user: account.user,
        salt,
        hash,
        version: randomUUID(),
        ...(reset && { temporaryUntil }),
      });
  db.transaction((sql) => {
    check(
      sql.prepare(findSession).get(sid, Date.now())?.value === session.value,
      expired,
      401,
    );
    check(
      sql
        .prepare("UPDATE security SET value=? WHERE id=? AND value=?")
        .run(value, row.id, row.value).changes,
      stale,
      409,
    );
    if (changeAdmin) {
      revokeRecovery(sql);
      sql
        .prepare("DELETE FROM security WHERE id LIKE 'session-%' AND value=?")
        .run(owner.id);
    } else {
      sql
        .prepare(
          "DELETE FROM security WHERE CASE WHEN id LIKE 'member-session-%' OR id LIKE 'change-session-%' THEN json_extract(value,'$.id')=? ELSE 0 END",
        )
        .run(target);
      sql
        .prepare(
          "DELETE FROM security WHERE CASE WHEN id LIKE 'member-pat-%' THEN json_extract(value,'$.user.id')=? ELSE 0 END",
        )
        .run(target);
    }
  });
  return reset ? { temporary, temporaryUntil } : { changed: true };
}
