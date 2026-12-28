import { memberSession } from "./session.ts";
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
export async function memberIdentity(db, key, onSession) {
  if (!key) return null;
  const row = await db.one(
    "SELECT value,expiry FROM security WHERE id=? AND expiry>?",
    "member-session-" + (await fingerprint(key)),
    Date.now(),
  );
  if (row) onSession?.(row.expiry);
  return row ? JSON.parse(row.value) : null;
}
// Identity and the session ID come from the verified browser adapter. Compare
// again under the write lock so logout, reset and expiry always win.
export function renewSession(db, sid, clock, expected) {
  return db.transaction((sql) => {
    const now = Date.now();
    const row = sql
      .prepare("SELECT expiry FROM security WHERE id=? AND expiry>?")
      .get(sid, now);
    if (!row || clock.limit <= now)
      return { status: 401, body: { error: "登录已过期" } };
    const current = { ...clock, expiry: row.expiry, now };
    if (row.expiry !== expected) return { status: 409, body: current };
    const expiry = Math.min(now + clock.idle, clock.limit);
    if (expiry > row.expiry) {
      sql.prepare("UPDATE security SET expiry=? WHERE id=?").run(expiry, sid);
      current.expiry = expiry;
    }
    return { status: 200, body: current };
  });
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
export async function authenticate(
  db,
  { mode, name, password, code = "", repeat, note = "" },
  priorReceipt = "",
  resumeViewer = "",
) {
  check(
    ["login", "register", "apply"].includes(mode) &&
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
  const applying = mode === "apply";
  if (applying) {
    check(!code && password === repeat, "请确认两次密码一致");
    check(
      typeof note === "string" && note.length <= 120 && !/\p{Cc}/u.test(note),
      "申请说明最多 120 字，请勿输入控制字符",
    );
  }
  const invite = code.trim() ? await fingerprint(code.trim()) : "";
  const findInvite =
    "SELECT id FROM security WHERE id LIKE 'invite-%' AND value=? AND expiry>?";
  if (registering || invite)
    check(invite && (await db.one(findInvite, invite, Date.now())), invalid);
  const id = "account-" + name.toLowerCase();
  const pendingId = "signup-" + name.toLowerCase();
  const record = await db.one("SELECT value FROM security WHERE id=?", id);
  const pending =
    mode === "login" &&
    !record &&
    (await db.one(
      "SELECT value FROM security WHERE id=? AND expiry>?",
      pendingId,
      Date.now(),
    ));
  const account = record
    ? JSON.parse(record.value)
    : pending && JSON.parse(pending.value);
  if (registering)
    check(!account, "账号已存在，请登录并填写邀请码，或更换账号");
  const salt = applying ? secret() : (account?.salt ?? secret());
  const hash = await memberHash(password, salt);
  if (applying) {
    const receipt = secret();
    const digest = await fingerprint(receipt);
    const previous = priorReceipt && (await fingerprint(priorReceipt));
    const result = db.transaction((sql) => {
      const at = Date.now();
      sql
        .prepare(
          "DELETE FROM security WHERE (id LIKE 'signup-%' OR id LIKE 'review-result-%') AND expiry<=?",
        )
        .run(at);
      // A second submission in the same browser must not lose its original receipt.
      if (
        previous &&
        sql
          .prepare(
            "SELECT 1 FROM security WHERE id=? AND json_extract(value,'$.digest')=?",
          )
          .get(pendingId, previous)
      )
        return priorReceipt;
      check(
        sql
          .prepare(
            "SELECT count(*) AS n FROM security WHERE id LIKE 'signup-%'",
          )
          .get().n < 200,
        "待审核申请已满，请联系管理员处理或使用邀请码",
        429,
      );
      // Return the same acknowledgement for duplicates. Never replace a pending
      // password or expose an existing account through the public form.
      const value = JSON.stringify({
        user: { id: "member-" + randomUUID(), name },
        salt,
        hash: hash.toString("hex"),
        at,
        note: note.trim(),
        digest,
      });
      sql
        .prepare(
          "INSERT OR IGNORE INTO security SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM security WHERE id=?)",
        )
        .run(pendingId, value, at + 7 * 86400000, id);
      return receipt;
    });
    return { pending: true, receipt: result };
  }
  if (!registering)
    check(
      account && timingSafeEqual(hash, Buffer.from(account.hash, "hex")),
      "账号或密码错误",
      401,
    );
  check(!pending, "注册申请正在等待管理员审核，请稍后再登录", 403);
  const user = account?.user ?? { id: "member-" + randomUUID(), name };
  const temporary = account?.temporaryUntil;
  if (resumeViewer)
    check(!temporary && user.id === resumeViewer, "请使用原账号登录", 403);
  if (temporary) {
    check(!invite, "请先修改临时密码，再使用邀请码加入工作组");
    check(
      !account.claimed && temporary > Date.now(),
      "临时密码已使用或过期，请联系管理员重新生成",
      401,
    );
  }
  const key = secret() + "." + Date.now(),
    session =
      (temporary ? "change-session-" : "member-session-") +
      (await fingerprint(key));
  const group = db.transaction((sql) => {
    const now = Date.now();
    const add = sql.prepare("INSERT INTO security VALUES (?,?,?)");
    const ticket = invite && sql.prepare(findInvite).get(invite, now);
    if (invite) check(ticket, invalid);
    if (registering) {
      check(
        sql
          .prepare("INSERT OR IGNORE INTO security VALUES (?,?,0)")
          .run(id, JSON.stringify({ user, salt, hash: hash.toString("hex") }))
          .changes,
        "账号已存在，请登录",
        409,
      );
      sql.prepare("DELETE FROM security WHERE id=?").run(pendingId);
    } else {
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
    add.run(
      session,
      JSON.stringify(user),
      temporary || now + memberSession.idle,
    );
    return group;
  });
  return { key, group };
}
