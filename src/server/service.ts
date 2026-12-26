import { uid, official, type User, type Member } from "../domain/plan.ts";
import { tokens, resolveToken } from "./tokens.ts";
import { batch, report } from "./automation.ts";
import { sample } from "../domain/sample.ts";
import { validate, authorize, check } from "./validate.ts";

type Arg = string | number;
export interface Store {
  one(sql: string, ...args: Arg[]): Promise<any>;
  all(sql: string, ...args: Arg[]): Promise<any[]>;
  write(sql: string, ...args: Arg[]): Promise<number>;
}
const enc = new TextEncoder();
async function derive(password: string, salt: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: enc.encode(salt),
      iterations: 100000,
    },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits)).join(".");
}
const json = JSON.stringify;
const member = (u: User, manager = false): Member => ({
  ...u,
  manager,
  projects: [],
});
const insert =
  "INSERT OR IGNORE INTO teams (id,name,revision,data,members,history) VALUES (?,?,1,?,?,'[]')";
export async function handle(
  db: Store,
  user: User | null,
  b: any,
  token: string,
  bearer = "",
) {
  const now = Date.now();
  const send = (value: unknown, status = 200, cookie = "") =>
    Response.json(value, {
      status,
      headers: {
        "cache-control": "private, no-store",
        ...(cookie ? { "set-cookie": cookie } : {}),
      },
    });
  try {
    const pat = bearer ? await resolveToken(db, bearer) : null;
    if (pat) {
      user = pat.user;
      check(
        [
          "list",
          "poll",
          "read",
          "report",
          "preview",
          "batch",
          "save",
          "join",
          "create",
          "grant",
          "revoke",
          "tokens",
          "mint",
        ].includes(b.op),
        "该请求仅支持网页身份验证",
        403,
      );
      if (pat.scope === "read")
        check(
          ["list", "poll", "read", "report", "preview"].includes(b.op),
          "此 Token 仅可读取",
          403,
        );
      if (["mint", "tokens", "revoke"].includes(b.op))
        check(pat.scope === "admin", "需管理员 Token 管理凭据", 403);
    }
    check(user, "请先登录", 401);
    const { op, group = "demo" } = b;
    check(typeof group === "string", "组编号无效");
    if (op === "poll" && !pat && !token && !b.admin) {
      const info = await db.one(
        "SELECT revision,(SELECT value FROM security WHERE id='founder') AS founder, EXISTS(SELECT 1 FROM security WHERE id='password') AS locked FROM teams WHERE id=? AND EXISTS(SELECT 1 FROM json_each(teams.members) AS m WHERE json_extract(m.value,'$.id')=?)",
        group,
        user.id,
      );
      if (
        info &&
        info.revision === b.revision &&
        b.setup === (!info.locked && JSON.parse(info.founder).id === user.id)
      )
        return send({ same: true });
    }
    let founder = await db.one("SELECT value FROM security WHERE id='founder'");
    if (!founder) {
      await db.write(
        "INSERT OR IGNORE INTO security VALUES ('founder',?,0)",
        json(user),
      );
      founder = await db.one("SELECT value FROM security WHERE id='founder'");
    }
    const first = JSON.parse(founder.value) as User;
    const secret = await db.one(
      "SELECT value FROM security WHERE id='password'",
    );
    const setup = !secret && user.id === first.id;
    const sid = "session-" + token;
    const admin = pat
      ? pat.scope === "admin"
      : !!(
          token &&
          (await db.one(
            "SELECT id FROM security WHERE id=? AND value=? AND expiry>?",
            sid,
            user.id,
            now,
          ))
        );
    if (["tokens", "mint", "revoke"].includes(op))
      return send(await tokens(db, user, b, admin));
    if (op === "logout") {
      await db.write(
        "DELETE FROM security WHERE id=? AND value=?",
        sid,
        user.id,
      );
      return send({}, 200, "sx=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    }
    if (op === "unlock") {
      const attempt = "tries-" + user.id;
      const tries = await db.one(
        "SELECT value FROM security WHERE id=? AND expiry>?",
        attempt,
        now,
      );
      check(Number(tries?.value || 0) < 6, "尝试过多，10 分钟后重试", 429);
      check(
        typeof b.password === "string" &&
          b.password.length >= 10 &&
          b.password.length <= 128,
        "密码长度应为 10–128 位",
      );
      if (!secret) {
        check(setup, "请联系站点创建人设置管理员密码", 403);
        const salt = uid();
        check(
          await db.write(
            "INSERT OR IGNORE INTO security VALUES ('password',?,0)",
            salt + ":" + (await derive(b.password, salt)),
          ),
          "密码已设置，请重新登录",
          409,
        );
      } else {
        const [salt, hash] = secret.value.split(":");
        if ((await derive(b.password, salt)) !== hash) {
          await db.write(
            "INSERT OR REPLACE INTO security VALUES (?,?,?)",
            attempt,
            String(Number(tries?.value || 0) + 1),
            now + 600000,
          );
          return send({ error: "管理员密码错误" }, 403);
        }
      }
      await db.write(
        "DELETE FROM security WHERE id=? OR (expiry>0 AND expiry<=?)",
        attempt,
        now,
      );
      const session = uid();
      await db.write(
        "INSERT INTO security VALUES (?,?,?)",
        "session-" + session,
        user.id,
        now + 1800000,
      );
      return send(
        { ok: true },
        200,
        "sx=" +
          session +
          "; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800" +
          (b.secure ? "; Secure" : ""),
      );
    }
    if (op === "create") {
      check(admin, "请先进入管理员系统", 403);
      const name = String(b.name || "").trim(),
        id = uid();
      check(name.length > 0 && name.length <= 40, "请输入 1–40 字的组名");
      check(
        await db.write(
          insert,
          id,
          name,
          json({ people: [], projects: [], calendar: official() }),
          json([member(user, true)]),
        ),
        "组名已存在",
      );
      return send({ id });
    }
    if (op === "list" || (group === "demo" && op === "read")) {
      if (!(await db.one("SELECT id FROM teams WHERE id='demo'")))
        await db.write(
          insert,
          "demo",
          "产品研发组",
          json(validate(sample())),
          json([member(first, true)]),
        );
    }
    if (op === "list") {
      const rows = await db.all(
        "SELECT id,name,members FROM teams ORDER BY rowid",
      );
      return send({
        user,
        admin,
        setup,
        groups: rows.map((r) => ({
          id: r.id,
          name: r.name,
          joined: JSON.parse(r.members).some((m: Member) => m.id === user!.id),
        })),
      });
    }
    if (op === "poll") {
      const info = await db.one("SELECT revision FROM teams WHERE id=?", group);
      if (
        info?.revision === b.revision &&
        admin === b.admin &&
        setup === b.setup
      )
        return send({ same: true });
    }
    const row = await db.one("SELECT * FROM teams WHERE id=?", group);
    check(row, "组不存在", 404);
    const members: Member[] = JSON.parse(row.members);
    let me = members.find((m) => m.id === user!.id);
    const data = JSON.parse(row.data),
      history = JSON.parse(row.history);
    let action = "",
      next = data;
    if (op === "join" && !me) {
      me = member(user);
      members.push(me);
      action = "加入工作组";
    }
    check(me, "请先选择并加入工作组", 403);
    if (op === "grant") {
      check(admin, "管理员会话已过期，请重新进入", 403);
      const target = members.find((m) => m.id === b.id);
      check(target, "用户不存在");
      target.manager = b.manager === true;
      target.projects = data.projects
        .filter(
          (p: any) => Array.isArray(b.projects) && b.projects.includes(p.id),
        )
        .map((p: any) => p.id);
      check(
        members.some((m) => m.manager),
        "至少保留一位组管理者",
      );
      action = "修改权限 · " + target.name;
    }
    check(
      [
        "grant",
        "join",
        "read",
        "poll",
        "preview",
        "batch",
        "save",
        "report",
      ].includes(op),
      "未知操作",
    );
    if (op === "report")
      return send({ revision: row.revision, ...report(data, b) });
    if (op === "preview" || op === "batch" || op === "save") {
      next = validate(op === "save" ? b.data : batch(data, b.ops));
      if (op === "preview")
        return send({ revision: row.revision, ...report(next, b) });
      authorize(data, next, me);
      action = String(b.action || "更新计划").slice(0, 100);
      for (const m of members)
        m.projects = m.projects.filter((id) =>
          next.projects.some((p: any) => p.id === id),
        );
    }
    if (action) {
      history.unshift({
        by: user.name + (pat ? " · AI / " + pat.name : ""),
        at: now,
        action,
      });
      history.splice(100);
      check(
        (op === "join" || b.revision === row.revision) &&
          (await db.write(
            "UPDATE teams SET revision=revision+1,data=?,members=?,history=? WHERE id=? AND revision=?",
            json(next),
            json(members),
            json(history),
            group,
            row.revision,
          )),
        "另一位成员刚刚更新了计划，已刷新，请核对后再操作",
        409,
      );
      row.revision++;
    }
    if (op === "batch")
      return send({
        revision: row.revision,
        applied: b.ops.length,
        conflicts: report(next, {}).conflicts,
      });
    return send({
      id: group,
      name: row.name,
      revision: row.revision,
      me,
      members: admin ? members : [],
      data: next,
      history,
      admin,
      setup,
    });
  } catch (e: any) {
    return send(
      { error: e.status ? e.message : "服务暂时不可用，请重试" },
      e.status || 500,
    );
  }
}
export async function endpoint(request: Request, db: Store, user: User | null) {
  if (request.headers.get("x-shixu") !== "1" || request.method !== "POST")
    return new Response(null, { status: 403 });
  const text = await request.text();
  if (text.length > 1200000)
    return Response.json({ error: "数据过大" }, { status: 413 });
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const token =
    request.headers.get("cookie")?.match(/(?:^|;\s*)sx=([a-f0-9-]+)/)?.[1] ||
    "";
  return handle(
    db,
    user,
    { ...b, secure: request.url.startsWith("https:") },
    token,
    request.headers.get("x-shixu-token") ||
      request.headers.get("authorization")?.match(/^Bearer (sx_.*)$/i)?.[1] ||
      "",
  );
}
