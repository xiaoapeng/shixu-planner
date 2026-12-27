// Local HTTPS identity adapter. Credentials and sessions never go in team snapshots.
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { fingerprint } from "./tokens.ts";
import { publicMembers } from "./projectUndo.ts";
import { check } from "./validate.ts";
const derive = promisify(scrypt);
export const secret = () => randomBytes(32).toString("hex");
const invalid = "邀请码无效、已使用或已过期";
export function memberHash(password, salt) {
  return derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 67108864 });
}
export async function memberIdentity(db, key) {
  if (!key) return null;
  const row = await db.one(
    "SELECT value FROM security WHERE id=? AND expiry>?",
    "member-session-" + (await fingerprint(key)),
    Date.now(),
  );
  return row ? JSON.parse(row.value) : null;
}
export async function signOut(db, key) {
  if (key) {
    const hash = await fingerprint(key);
    await db.write(
      "DELETE FROM security WHERE id IN (?,?)",
      "member-session-" + hash,
      "change-session-" + hash,
    );
  }
}
export async function authenticate(db, { mode, name, password, code = "" }) {
  check(
    ["login", "register"].includes(mode) &&
      typeof name === "string" &&
      typeof code === "string",
    "请检查账号和邀请码",
  );
  name = name.trim().normalize("NFKC");
  // A pre-upgrade member called admin keeps their own UUID and permissions.
  const legacy = mode === "login" && name.toLowerCase() === "member:admin";
  check(name.toLowerCase() !== "admin", "admin 是保留的管理员账号");
  if (legacy) name = "admin";
  check(
    /^[\p{L}\p{N}_.-]{2,32}$/u.test(name),
    "账号需 2–32 位，可用中文、字母、数字、点、下划线或短横线",
  );
  check(
    typeof password === "string" &&
      password.length >= 9 &&
      password.length <= 128 &&
      password.trim(),
    "密码需 9–128 位",
  );
  const registering = mode === "register";
  const invite = code.trim() ? await fingerprint(code.trim()) : "";
  const findInvite =
    "SELECT id FROM security WHERE id LIKE 'invite-%' AND value=? AND expiry>?";
  if (registering || invite)
    check(invite && (await db.one(findInvite, invite, Date.now())), invalid);
  const id = "account-" + name.toLowerCase();
  const record = await db.one("SELECT value FROM security WHERE id=?", id);
  const account = record && JSON.parse(record.value);
  if (registering)
    check(!account, "账号已存在，请登录并填写邀请码，或更换账号");
  const salt = account?.salt ?? secret();
  const hash = await memberHash(password, salt);
  if (!registering)
    check(
      account && timingSafeEqual(hash, Buffer.from(account.hash, "hex")),
      "账号或密码错误",
      401,
    );
  const user = account?.user ?? { id: "member-" + randomUUID(), name };
  const temporary = account?.temporaryUntil;
  if (temporary) {
    check(!invite, "请先修改临时密码，再使用邀请码加入工作组");
    check(
      !account.claimed && temporary > Date.now(),
      "临时密码已使用或过期，请联系管理员重新生成",
      401,
    );
  }
  const key = secret(),
    session =
      (temporary ? "change-session-" : "member-session-") +
      (await fingerprint(key));
  const group = db.transaction((sql) => {
    const now = Date.now();
    const add = sql.prepare("INSERT INTO security VALUES (?,?,?)");
    const ticket = invite && sql.prepare(findInvite).get(invite, now);
    if (invite) check(ticket, invalid);
    if (registering)
      check(
        sql
          .prepare("INSERT OR IGNORE INTO security VALUES (?,?,0)")
          .run(id, JSON.stringify({ user, salt, hash: hash.toString("hex") }))
          .changes,
        "账号已存在，请登录",
        409,
      );
    else {
      // Hash verification yielded. Never issue a session for a replaced credential.
      check(
        sql
          .prepare("SELECT 1 FROM security WHERE id=? AND value=?")
          .get(id, record.value),
        "密码已更新，请重新登录",
        409,
      );
      if (temporary) {
        check(temporary > now, "临时密码已过期", 401);
        sql
          .prepare("UPDATE security SET value=? WHERE id=?")
          .run(JSON.stringify({ ...account, claimed: true }), id);
      }
    }
    let group = "";
    if (ticket) {
      group = ticket.id.slice("invite-".length);
      const team = sql
        .prepare("SELECT revision,members,history FROM teams WHERE id=?")
        .get(group);
      check(team, invalid);
      const members = publicMembers(JSON.parse(team.members));
      check(!members.some((m) => m.id === user.id), "已经加入该组，请直接登录");
      members.push({ ...user, manager: false, projects: [] });
      const history = [
        { by: user.name, at: now, action: "受邀加入工作组" },
        ...JSON.parse(team.history),
      ].slice(0, 100);
      check(
        sql
          .prepare(
            "UPDATE teams SET members=?,history=?,revision=revision+1 WHERE id=? AND revision=?",
          )
          .run(
            JSON.stringify(members),
            JSON.stringify(history),
            group,
            team.revision,
          ).changes,
        "组版本已更新，请重试",
        409,
      );
      sql.prepare("DELETE FROM security WHERE id=?").run(ticket.id);
    }
    sql
      .prepare(
        "DELETE FROM security WHERE (id LIKE 'member-session-%' OR id LIKE 'change-session-%') AND expiry<=?",
      )
      .run(now);
    add.run(session, JSON.stringify(user), temporary || now + 7 * 86400000);
    return group;
  });
  return { key, group };
}
