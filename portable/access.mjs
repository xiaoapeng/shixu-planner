import {
  adminSession,
  memberSession,
  sessionClock,
} from "../src/server/session.ts";
import { reviewRequests } from "./registrations.mjs";
import { passwordRequest, pendingChange } from "./passwords.mjs";
import { handle, endpoint } from "../src/server/service.ts";
import { fingerprint, tokens } from "../src/server/tokens.ts";
import {
  authenticate,
  renewSession,
  memberIdentity,
  signOut,
} from "../src/server/accounts.mjs";
import { factorySummary, resetFactory, owner } from "./factory.mjs";
import { check } from "../src/server/validate.ts";
import { loginLimits } from "./login-queue.mjs";
export { loginLimits };

export async function phoneRequest(db, mode, body, member = null) {
  const { value, status } = await memberReply(db, mode, body, member);
  return Response.json(value, { status });
}

async function unpack(response) {
  return { value: await response.json(), status: response.status };
}

async function memberReply(db, mode, body, member) {
  if (
    mode !== "member" ||
    !member ||
    ![
      "read",
      "list",
      "poll",
      "versions",
      "version",
      "save",
      "publish",
      "snapshot",
      "bind",
      "progress",
      "accept",
      "verifyEffort",
      "logEffort",
      "workHistory",
      "transition",
    ].includes(body?.op)
  ) {
    return {
      value: { error: "请使用已登录账号在授权范围内操作" },
      status: 403,
    };
  }
  const reply = await unpack(await handle(db, member, body, ""));
  const { value } = reply;
  if (value.groups) value.groups = value.groups.filter((g) => g.joined);
  if (value.groups || value.me) value.mobile = mode;
  return reply;
}

export function page(res, content, title = "局域网入口") {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>时序 · ${title}</title>
 <style>
 *{box-sizing:border-box}
 body{font:16px/1.55 system-ui;background:#f4f7fc;color:#20334f;padding:clamp(16px,8vh,96px) 14px;margin:0}
 main{max-width:420px;margin:auto;background:white;padding:clamp(20px,6vw,34px);border:1px solid #dfe6f1;border-radius:18px;box-shadow:0 10px 35px #143b7310}
 h1{font-size:22px;display:flex;gap:12px;align-items:center;margin:0}
 h1:before{content:"";display:block;width:30px;height:30px;border-radius:8px;background:linear-gradient(#fff,#fff) 6px 8px/13px 3px no-repeat,linear-gradient(#fff,#fff) 11px 14px/13px 3px no-repeat,linear-gradient(#fff,#fff) 6px 20px/13px 3px no-repeat,#265fed}
 p,small{font-size:14px;color:#52647f}p{margin:12px 0 20px}
 strong,small{display:block;overflow-wrap:anywhere}strong[role=alert]{color:#b72e37;font-size:14px}
 a{color:#174fc2;font-size:14px;display:block;text-align:center;text-underline-offset:3px}
 .signup{display:flex;justify-content:center;gap:22px;flex-wrap:wrap;margin:6px 0 14px}
 .signup a{padding:6px 0;font-weight:550}
 label,summary{font-size:14px;font-weight:550}summary{color:#52647f}
 input,button{font:16px/1.4 system-ui;width:100%;padding:11px 12px;border:1px solid #c8d3e1;border-radius:9px;margin:6px 0 14px}
 input:read-only{background:#f4f7fc}button{margin:18px 0 14px;background:#2357ce;color:white;border:0;font-weight:600}
 :focus-visible{outline:3px solid #b3ceff;outline-offset:1px}button,summary{cursor:pointer}button.stop{background:#edf2fb;color:#324975}
 </style>
 <main><h1>时序 · ${title}</h1>${content}</main></html>`);
}
export async function body(req, limit) {
  const chunks = [];
  let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    if (n > limit) throw Error();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
export function guard(origin, handler) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    res.setHeader("Referrer-Policy", "same-origin");
    if (
      req.headers.host !== new URL(origin).host ||
      !["GET", "POST"].includes(req.method) ||
      (req.method === "POST" &&
        req.headers.origin !== origin &&
        !(req.headers.origin === undefined && personalRequest(req)))
    )
      return res.writeHead(403).end();
    try {
      await handler(req, res, req.url.split("?")[0]);
    } catch {
      res.writeHead(400).end();
    }
  };
}

// A CLI carries no ambient browser credentials and can only use the member
// namespace. Legacy administrator keys remain local to the desktop adapter.
function personalRequest(req) {
  return (
    req.method === "POST" &&
    req.url === "/api/plan" &&
    !req.headers.cookie &&
    !req.headers.authorization &&
    req.headers["x-shixu"] === "1" &&
    /^sx_member_[a-f0-9]{64}$/.test(req.headers["x-shixu-token"])
  );
}

function safe(s) {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
function loginPage(
  res,
  mode,
  message = "",
  back = "",
  fields = {},
  hasReceipt = false,
) {
  if (mode === "apply")
    return page(
      res,
      `
    <p>无需邀请码。管理员审核通过并分配工作组后，用下方账号和密码登录。申请保留 7 天。</p>
    <form method="post" action="/member">
      <input type="hidden" name="mode" value="apply">
      <label>账号<input name="name" required autocomplete="username" minlength="2" maxlength="32" value="${safe(fields.name ?? "")}" placeholder="2–32 位，支持中文"></label>
      <label>设置密码<input type="password" name="password" required autocomplete="new-password" minlength="9" maxlength="128" placeholder="至少 9 位"></label>
      <label>确认密码<input type="password" name="repeat" required autocomplete="new-password" minlength="9" maxlength="128"></label>
      <label>申请说明（选填）<input name="note" maxlength="120" value="${safe(fields.note ?? "")}" placeholder="姓名、团队或希望加入的工作组"></label>
      <strong role="alert">${safe(message)}</strong>
      <button>提交申请</button>
    </form><div class="signup"><a href="/login">返回登录</a><a href="/register">凭邀请注册</a></div>`,
      "申请注册",
    );
  const setup = mode === "setup",
    register = mode === "register",
    newPassword = setup || register;
  page(
    res,
    `
  <p>${setup ? "首次提交成功后，所设密码将成为超级管理员 admin 的登录密码。请妥善保管。" : register ? "从管理员获取一次性邀请码。注册后默认只读。" : "使用个人账号或超级管理员 admin 登录。"}</p>
  <form method="post" action="/member">
    <input type="hidden" name="mode" value="${mode}">
    <input type="hidden" name="back" value="${safe(encodeURIComponent(back))}">
    <label>账号<input name="name" autocomplete="username" required minlength="2" maxlength="32" ${setup ? 'value="admin" readonly' : ""}></label>
    <label>${setup ? "管理员密码" : "密码"}<input type="password" name="password" required minlength="9" maxlength="128" autocomplete="${newPassword ? "new-password" : "current-password"}" placeholder="至少 9 位"></label>
    ${setup ? '<label>确认密码<input type="password" name="repeat" autocomplete="new-password" minlength="9" maxlength="128" required></label>' : register ? '<label>邀请码<input name="code" required></label>' : '<details><summary>使用邀请码加入新工作组</summary><input name="code" aria-label="邀请码" placeholder="可选"></details>'}
    <strong role="alert" ${message.startsWith("密码已更新，请使用") ? 'style="color:#12744b"' : ""}>${safe(message)}</strong>
    <button>${setup ? "设置密码并登录" : register ? "注册并加入工作组" : "登录"}</button>
  </form>
  ${hasReceipt && !setup && !register ? '<a href="/apply/submitted">查看注册申请进度</a>' : ""}
  ${setup ? "" : register ? '<div class="signup"><a href="/login">返回登录</a><a href="/apply">没有邀请码？申请注册</a></div>' : '<div class="signup"><a href="/apply">申请注册</a><a href="/register">凭邀请注册</a></div><details style="margin-top:18px"><summary>忘记密码？</summary><p>成员请联系超级管理员核实身份，领取 15 分钟内有效的一次性临时密码。在上方登录后设置新密码。</p><a href="/recover">使用离线恢复码找回 admin</a></details>'}`,
    setup ? "设置管理员密码" : register ? "受邀注册" : "成员登录",
  );
}
async function applicationStatus(db, res, receipt) {
  if (!receipt)
    return page(
      res,
      '<p>未找到有效申请。请在提交申请的浏览器查看，或直接登录。</p><a href="/login">返回登录</a>',
      "查询注册申请",
    );
  const digest = await fingerprint(receipt);
  const row = await db.one(
    "SELECT value FROM security WHERE id=? AND expiry>?",
    "review-result-" + digest,
    Date.now(),
  );
  const reference =
    "<strong>申请编号 " + digest.slice(0, 8).toUpperCase() + "</strong>";
  if (row?.value === "approved")
    return page(
      res,
      reference +
        '<p>已加入管理员指定的工作组，请使用申请时设置的密码登录。</p><a href="/login">前往登录</a>',
      "审核已通过",
    );
  if (row?.value === "rejected")
    return page(
      res,
      reference +
        '<p>本次申请未创建账号。请与管理员核实身份和所属工作组后重新申请。</p><a href="/apply">重新申请</a>',
      "申请未通过",
    );
  return page(
    res,
    reference +
      '<p>请在此浏览器查看审核结果，申请有效期为 7 天。管理员如需核实身份，可提供上方编号，无需提供密码。</p><p>重复申请不会覆盖原申请或已有账号。若之前申请过，请用原密码登录或联系管理员。</p><div class="signup"><a href="/apply/submitted">刷新审核结果</a><a href="/login">返回登录</a></div>',
    "申请已提交",
  );
}

function recoveryPage(res, message = "") {
  return page(
    res,
    `<p>重设 admin 密码需要预先保存的一次性恢复码。请勿通过恢复出厂设置找回密码，该操作会清空站点数据。</p>
 <form method="post" action="/member">
 <input type="hidden" name="mode" value="recoverAdmin">
 <label>一次性恢复码<input name="code" required type="password" maxlength="100" autocomplete="off" placeholder="粘贴完整恢复码，可含短横线"></label>
 <label>新密码<input name="next" type="password" autocomplete="new-password" minlength="9" maxlength="128" required placeholder="9–128 位"></label>
 <label>确认新密码<input name="repeat" type="password" autocomplete="new-password" minlength="9" maxlength="128" required></label>
 <p>重设后，admin 将在所有设备上退出登录，该账号的 API 令牌和本次恢复码将失效。项目和成员账号保留。重新登录后请生成新的恢复码。</p>
 <strong role="alert">${safe(message)}</strong>
 <button>重设 admin 密码</button></form><a href="/login">返回登录</a>`,
    "找回管理员密码",
  );
}
function changePage(res, message = "") {
  return page(
    res,
    `<p>临时密码已使用。请在有效期内设置自己的密码，完成后用新密码重新登录。</p>
  <form method="post" action="/member">
    <input type="hidden" name="mode" value="finishPassword">
    <label>新密码<input type="password" name="next" autocomplete="new-password" minlength="9" maxlength="128" placeholder="9–128 位，不能与临时密码相同" required></label>
    <label>确认新密码<input type="password" name="repeat" autocomplete="new-password" minlength="9" maxlength="128" required></label>
    <strong role="alert">${safe(message)}</strong>
    <button>设置新密码</button>
  </form>
  <details><summary>无法继续？</summary>
    <form method="post" action="/member"><p>退出后需向管理员重新领取临时密码。</p><button class="stop" name="mode" value="logout">退出并返回登录</button></form>
  </details>`,
    "设置新密码",
  );
}
function json(res, status, data) {
  res.writeHead(status, { "content-type": "application/json" });
  return res.end(JSON.stringify(data));
}

export function access(
  store,
  events,
  serveFile,
  { allowSetup = true, development = false, limits = loginLimits() } = {},
) {
  const { attempts } = limits;
  return async function route(req, res, path, origin) {
    const db = store.scoped();
    const tls = origin.startsWith("https:");
    const prefix = tls ? "__Host-" : development ? "sx-dev-" : "sx-local-";
    const cookie = (name) =>
      req.headers.cookie
        ?.split(/;\s*/)
        .find((s) => s.startsWith(prefix + name + "="))
        ?.slice((prefix + name + "=").length) ?? "";
    const admin = cookie("admin");
    const member = cookie("member");
    const receipt = cookie("application");
    function setCookies(token = "", key = "") {
      const opts =
        "; Path=/; HttpOnly; SameSite=Lax; " +
        (tls ? "Secure; " : "") +
        "Max-Age=";
      res.setHeader("Set-Cookie", [
        prefix +
          "admin=" +
          token +
          opts +
          (token ? adminSession.limit / 1000 : 0),
        prefix +
          "member=" +
          key +
          opts +
          (key ? memberSession.limit / 1000 : 0),
        ...(receipt ? [prefix + "application=" + opts + "0"] : []),
      ]);
    }
    let clock;
    async function identify() {
      const row =
        admin &&
        (await db.one(
          "SELECT expiry FROM security WHERE id=? AND value=? AND expiry>?",
          "session-" + admin,
          owner.id,
          Date.now(),
        ));
      if (row) {
        clock = sessionClock(admin, row.expiry, true);
        return owner;
      }
      return memberIdentity(db, member, (expiry) => {
        clock = sessionClock(member, expiry, false);
      });
    }
    async function logout() {
      if (admin)
        await db.write(
          "DELETE FROM security WHERE id=? AND value=?",
          "session-" + admin,
          owner.id,
        );
      await signOut(db, member);
    }
    const configured = !!(await db.one(
      "SELECT 1 FROM security WHERE id='password'",
    ));
    // Also fail closed after a reset while the external listener is running.
    if (!configured && !allowSetup)
      return res.writeHead(503).end("Service unavailable");
    if (
      req.method === "POST" &&
      path === "/api/plan" &&
      (req.headers["x-shixu-token"] || req.headers.authorization)
    ) {
      if (!configured || !personalRequest(req))
        return json(res, 403, { error: "请单独使用成员个人 Token" });
      const result = await endpoint(
        new Request(origin + path, {
          method: "POST",
          headers: {
            "x-shixu": "1",
            "x-shixu-token": req.headers["x-shixu-token"],
          },
          body: await body(req, 3000000),
        }),
        db,
        null,
        true,
      );
      res.writeHead(result.status, Object.fromEntries(result.headers));
      return res.end(Buffer.from(await result.arrayBuffer()));
    }
    // Finish reading the bounded form before checking the session for queue admission.
    const memberForm =
      req.method === "POST" && path === "/member"
        ? Object.fromEntries(new URLSearchParams(await body(req, 4096)))
        : null;
    const user = configured ? await identify() : null;
    const isAdmin = user === owner;
    if (req.method === "POST" && path === "/registrations") {
      const f = Object.fromEntries(new URLSearchParams(await body(req, 4096)));
      if (!isAdmin)
        return json(res, 403, { error: "仅超级管理员可审核注册申请" });
      try {
        return json(res, 200, reviewRequests(db, admin, f));
      } catch (e) {
        return json(res, e.status || 500, {
          error: e.status ? e.message : "审核未完成，请刷新后重试",
        });
      }
    }
    if (memberForm?.mode === "renew") {
      if (!user) return json(res, 401, { error: "登录已过期" });
      if (
        req.headers["x-shixu-session"] !== "renew" ||
        memberForm.viewer !== user.id
      )
        return json(res, 403, { error: "请核对登录账号" });
      if (!/^\d{13}$/.test(memberForm.expiry))
        return json(res, 400, { error: "请核对会话期限" });
      const sid = isAdmin
        ? "session-" + admin
        : "member-session-" + (await fingerprint(member));
      const { status, body } = renewSession(
        db,
        sid,
        clock,
        Number(memberForm.expiry),
      );
      return json(res, status, body);
    }
    if (memberForm) {
      const f = memberForm;
      const resume = req.headers["x-shixu-session"] === "resume";
      if (
        resume &&
        (!configured ||
          f.mode !== "login" ||
          !f.viewer ||
          f.code ||
          (user && user.id !== f.viewer))
      )
        return json(res, 403, { error: "请使用原账号登录" });
      if (f.mode === "logout") {
        await logout();
        setCookies();
        if (req.headers["x-shixu-session"] === "end")
          return res.writeHead(204, { "x-shixu-session": "ended" }).end();
        return res.writeHead(303, { location: "/login" }).end();
      }
      const factory = f.mode === "inspect" || f.mode === "reset";
      if (factory && !isAdmin)
        return json(res, 403, { error: "仅超级管理员可操作" });
      const managing = [
        "recoveryStatus",
        "issueRecovery",
        "revokeRecovery",
        "passwordList",
        "changePassword",
        "resetPassword",
      ].includes(f.mode);
      const recovery = f.mode === "recoverAdmin";
      const finish = f.mode === "finishPassword";
      const mode = !configured
        ? "setup"
        : ["register", "apply"].includes(f.mode)
          ? f.mode
          : "login";
      const ip = (mode === "apply" ? "apply:" : "") + req.socket.remoteAddress;
      const now = Date.now();
      for (const [k, r] of attempts) if (r.until <= now) attempts.delete(k);
      const stats = attempts.get(ip) ?? { until: now + 600000, n: 0 };
      function unavailable(status, error, seconds) {
        res.statusCode = status;
        res.setHeader("Retry-After", seconds);
        if (managing || factory || resume) return json(res, status, { error });
        if (recovery) return recoveryPage(res, error);
        if (finish) return changePage(res, error);
        return loginPage(res, mode, error, "", f, !!receipt);
      }
      if (stats.n >= (mode === "apply" ? 5 : 10)) {
        limits.rateLimited++;
        return unavailable(
          429,
          "尝试过多，请稍后再试",
          Math.ceil((stats.until - now) / 1000),
        );
      }
      // Reserve source quota while waiting so concurrent submissions cannot
      // bypass it. A cancelled or busy request has not attempted verification.
      stats.n++;
      attempts.set(ip, stats);
      const release = await limits.acquire(
        isAdmin && (managing || factory),
        res,
      );
      if (!release || res.destroyed) {
        release?.();
        stats.n--;
        if (res.destroyed) return;
        return unavailable(503, "账号服务繁忙，请稍后重试", 2);
      }
      let back = "";
      try {
        if (factory) {
          if (f.mode === "inspect") {
            const summary = factorySummary(db, admin);
            stats.n--;
            return json(res, 200, summary);
          }
          const file = await resetFactory(db, admin, f);
          attempts.clear();
          setCookies();
          return json(res, 200, { file });
        }
        if (recovery) {
          check(configured, "站点尚未初始化", 409);
          await passwordRequest(db, {}, f);
          if (attempts.get(ip) === stats) attempts.delete(ip);
          await logout();
          setCookies();
          return res.writeHead(303, { location: "/login?changed=1" }).end();
        }
        if (managing || finish) {
          check(configured && (finish ? !user : !!user), "请重新登录", 401);
          const result = await passwordRequest(
            db,
            { admin: isAdmin ? admin : "", member },
            f,
          );
          if (attempts.get(ip) === stats) attempts.delete(ip);
          if (result.changed) setCookies();
          if (finish)
            return res.writeHead(303, { location: "/login?changed=1" }).end();
          return json(res, 200, result);
        }
        back = decodeURIComponent(f.back || "");
        check(f.mode === mode, "站点状态已变化，请重新确认登录方式", 409);
        if (mode === "apply") {
          const submission = await authenticate(db, f, receipt);
          res.setHeader(
            "Set-Cookie",
            prefix +
              "application=" +
              submission.receipt +
              "; Path=/; HttpOnly; SameSite=Lax; " +
              (tls ? "Secure; " : "") +
              "Max-Age=604800",
          );
          return res.writeHead(303, { location: "/apply/submitted" }).end();
        }
        const name = f.name?.normalize("NFKC").trim().toLowerCase();
        let token = "",
          key = "",
          group = "";
        if (mode === "setup" || name === "admin") {
          check(
            name === "admin" && mode !== "register" && !f.code,
            "admin 为保留账号，不能邀请注册",
          );
          if (mode === "setup")
            check(
              f.repeat === f.password && f.password?.trim(),
              "请确认两次密码一致且不全为空格",
            );
          if (resume) check(f.viewer === owner.id, "请使用原账号登录", 403);
          const auth = await handle(
            db,
            owner,
            { op: "unlock", password: f.password, secure: tls },
            "",
            "",
            true,
          );
          if (!auth.ok)
            throw Object.assign(Error((await auth.json()).error), {
              status: auth.status,
            });
          token = auth.headers.get("set-cookie").split(";")[0].slice(3);
          if (
            mode === "setup" &&
            (await db.one("SELECT 1 FROM security WHERE id='site-generation'"))
          ) {
            await db.write(
              "INSERT OR IGNORE INTO teams (id,name,revision,data,members,history) VALUES ('demo','默认工作组',1,?,?,'[]')",
              JSON.stringify({ people: [], projects: [], calendar: {} }),
              JSON.stringify([{ ...owner, manager: true, projects: [] }]),
            );
          }
        } else {
          ({ key, group } = await authenticate(
            db,
            f,
            "",
            resume ? f.viewer : "",
          ));
        }
        if (attempts.get(ip) === stats) attempts.delete(ip);
        await logout();
        setCookies(token, key);
        if (resume) return json(res, 200, { ok: true });
        const location = group
          ? "/?group=" + encodeURIComponent(group)
          : back.startsWith("/?")
            ? "/" + new URL(back, origin).search
            : "/";
        return res.writeHead(303, { location }).end();
      } catch (e) {
        if (factory)
          return json(res, e.status || 500, {
            error: e.status
              ? e.message
              : "备份或重置失败，原数据已保留。请检查存储空间和目录权限。",
          });
        const error = e.status ? e.message : "操作失败，请稍后重试";
        if (resume) return json(res, e.status || 500, { error });
        if (recovery) return recoveryPage(res, error);
        if (managing) return json(res, e.status || 500, { error });
        if (finish) {
          if (e.status === 401)
            return loginPage(
              res,
              "login",
              "临时密码已失效，请联系管理员重新生成",
            );
          return changePage(res, error);
        }
        return loginPage(
          res,
          mode,
          e.status ? e.message : "暂时无法登录，请稍后重试",
          back,
          f,
          !!receipt,
        );
      } finally {
        release();
      }
    }
    if (req.method === "POST") {
      if (path !== "/api/plan" || req.headers["x-shixu"] !== "1")
        return json(res, 403, { error: "请求无效" });
      if (!user) {
        res.setHeader("x-shixu-session", "expired");
        return json(res, 401, { error: "请重新登录" });
      }
      const data = JSON.parse(await body(req, 3000000));
      if (!isAdmin && ["tokens", "mint", "revoke"].includes(data?.op)) {
        try {
          const sid = "member-session-" + (await fingerprint(member));
          return json(res, 200, await tokens(db, user, data, false, sid));
        } catch (e) {
          return json(res, e.status || 500, {
            error: e.status ? e.message : "暂时无法管理 Token，请稍后再试",
          });
        }
      }
      if (["unlock", "logout"].includes(data?.op))
        return json(res, 403, { error: "请使用账号登录页" });
      const { status, value: result } = isAdmin
        ? await unpack(
            await handle(db, owner, { ...data, secure: tls }, admin, "", true),
          )
        : await memberReply(db, "member", data, user);
      // Preserve owner IDs and the historical authors in old plans.
      if (isAdmin && result.me) result.me.name = owner.name;
      for (const profile of [
        ...(result.members ?? []),
        ...(result.work?.accounts ?? []),
      ]) {
        if (profile.id === owner.id) profile.name = owner.name;
      }
      if (isAdmin && result.groups) result.localAccounts = true;
      if (
        status >= 200 &&
        status < 300 &&
        ["read", "poll", "join"].includes(data?.op)
      ) {
        const generation =
          (
            await db.one(
              "SELECT value FROM security WHERE id='site-generation'",
            )
          )?.value ?? "";
        res.setHeader(
          "x-shixu-clock",
          JSON.stringify({ ...clock, viewer: user.id, generation }),
        );
      }
      return json(res, status, result);
    }
    if (
      !user &&
      ["/", "/login", "/register", "/apply"].includes(path) &&
      (await pendingChange(db, member))
    )
      return changePage(res);
    if (path === "/recover" && configured) return recoveryPage(res);
    if (path === "/api/events")
      return events.open(
        res,
        new URL(req.url, origin).searchParams.get("group"),
        identify,
      );
    if (configured && path === "/apply/submitted")
      return applicationStatus(db, res, receipt);
    if (
      path === "/login" ||
      path === "/register" ||
      path === "/apply" ||
      (!user && path === "/")
    )
      return loginPage(
        res,
        !configured
          ? "setup"
          : path === "/apply"
            ? "apply"
            : path === "/register"
              ? "register"
              : "login",
        path === "/login" &&
          new URL(req.url, origin).searchParams.get("changed") === "1"
          ? "密码已更新，请使用新密码登录。"
          : "",
        path === "/" ? req.url : "",
        {},
        !!receipt,
      );
    if (!user || path === "/pair") return res.writeHead(403).end();
    return serveFile(res, path);
  };
}
