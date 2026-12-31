import { textPrefix } from "../domain/names.ts";
import { samePlanValue } from "../domain/planValue.ts";
import { adminSession } from "./session.ts";
import {
  adminDirectory,
  prepareDirectoryChange,
  commitDirectoryChange,
  projectGrants,
} from "./adminDirectory.ts";
import { readSnapshots } from "./snapshots.ts";
import { resolveBaselines, protectBaselines } from "./baselines.ts";
import {
  readLedger,
  readHistoryPage,
  type LedgerMove,
  type LedgerSummary,
} from "./ledger.ts";
import { verifyEffort } from "./effortReview.ts";
import {
  containers,
  official,
  validDate,
  hasTreeData,
  hasResources,
  type User,
  type Member,
  type Data,
  type State,
} from "../domain/plan.ts";
import { uid, today } from "../runtime.ts";
import { tokens, resolveToken, fingerprint } from "./tokens.ts";
import { pruneGrants, restoreGrants, publicMembers } from "./projectUndo.ts";
import {
  applyWork,
  loadWork,
  pruneWork,
  visibleWork,
  recordPlanFacts,
} from "./execution.ts";
import { batch, report, conflictReport } from "./automation.ts";
import { sample } from "../domain/sample.ts";
import { phaseChangeProblem } from "../domain/phaseBand.ts";
import { assertPublishedChange } from "../domain/scenarios.ts";
import {
  validate,
  validatePlan,
  authorize,
  check,
  checkStoredPlan,
  hasTaskDetails,
  taskDetailsUpgrade,
  hasPlanningData,
  hasDependencyTree,
  hasPhaseDependencies,
  hasPhaseDeadlines,
  hasDualDelivery,
  protectSchedule,
} from "./validate.ts";

type Arg = string | number;
export interface Store {
  readonly snapshotScope?: object;
  one<T>(sql: string, ...args: Arg[]): Promise<T | null>;
  all<T>(sql: string, ...args: Arg[]): Promise<T[]>;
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
function reason(value: unknown) {
  check(
    typeof value === "string" &&
      value.trim().length > 0 &&
      value.trim().length <= 100,
    "请填写 1–100 字的原因",
  );
  return value.trim();
}
export async function encodeAdminPassword(password: string) {
  const salt = uid();
  return salt + ":" + (await derive(password, salt));
}
export async function matchesAdminPassword(password: string, value: string) {
  const [salt, hash] = value.split(":");
  return (await derive(password, salt)) === hash;
}
export async function verifyAdminPassword(
  db: Store,
  userId: string,
  password: unknown,
  secret: { value: string } | null,
  setup: boolean,
  now: number,
) {
  const attempt = "tries-" + userId;
  const tries = await db.one<{ value: string }>(
    "SELECT value FROM security WHERE id=? AND expiry>?",
    attempt,
    now,
  );
  check(Number(tries?.value || 0) < 6, "尝试过多，10 分钟后重试", 429);
  check(
    typeof password === "string" &&
      password.length >= 9 &&
      password.length <= 128,
    "密码长度应为 9–128 位",
  );
  if (!secret) {
    check(setup, "请联系站点创建人设置管理员密码", 403);
    secret = { value: await encodeAdminPassword(password) };
    check(
      await db.write(
        "INSERT OR IGNORE INTO security VALUES ('password',?,0)",
        secret.value,
      ),
      "密码已设置，请重新登录",
      409,
    );
  } else {
    if (!(await matchesAdminPassword(password, secret.value))) {
      await db.write(
        "INSERT OR REPLACE INTO security VALUES (?,?,?)",
        attempt,
        String(Number(tries?.value || 0) + 1),
        now + 600000,
      );
      check(false, "管理员密码错误", 403);
    }
  }
  await db.write(
    "DELETE FROM security WHERE id=? OR (expiry>0 AND expiry<=?)",
    attempt,
    now,
  );
  return secret.value;
}

export const tokenOperations: readonly string[] = Object.freeze([
  "list",
  "poll",
  "read",
  "report",
  "preview",
  "batch",
  "save",
  "versions",
  "version",
  "snapshot",
  "publish",
  "join",
  "create",
  "grant",
  "revoke",
  "tokens",
  "mint",
]);

export async function handle(
  db: Store,
  user: User | null,
  b: Record<string, unknown>,
  token: string,
  bearer = "",
  localAccounts = false,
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
    check(b && typeof b.op === "string", "请求缺少操作类型");
    const pat = bearer ? await resolveToken(db, bearer) : null;
    if (pat) {
      user = pat.user;
      if (pat.personal)
        check(
          localAccounts &&
            user.id.startsWith("member-") &&
            ["read", "write"].includes(pat.scope) &&
            b.op !== "join",
          "个人 Token 仅可访问本人已加入的工作组",
          403,
        );
      check(tokenOperations.includes(b.op), "该请求仅支持网页身份验证", 403);
      if (pat.scope === "read")
        check(
          [
            "list",
            "poll",
            "read",
            "report",
            "preview",
            "versions",
            "version",
          ].includes(b.op),
          "此 Token 仅可读取",
          403,
        );
      if (["mint", "tokens", "revoke"].includes(b.op))
        check(pat.scope === "admin", "需管理员 Token 管理凭据", 403);
    }
    check(user, "请先登录", 401);
    const { op, group = "demo" } = b;
    check(typeof group === "string", "组编号无效");
    // The cached account is a precondition, never the source of identity.
    const sameViewer = b.viewer === undefined || b.viewer === user.id;
    const planWrite = ["save", "publish", "snapshot"].includes(op);
    if (planWrite) check(sameViewer, "登录账号已切换，请刷新后再操作", 409);
    const writeId = planWrite ? b.writeId : undefined;
    if (writeId !== undefined)
      check(
        !pat &&
          b.viewer === user.id &&
          typeof writeId === "string" &&
          /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(writeId),
        "计划提交编号或页面账号无效",
      );
    if (op === "poll" && sameViewer && !pat && !token && !b.admin) {
      const info = await db.one<{
        revision: number;
        locked: number;
        founder: string;
      }>(
        "SELECT revision,(SELECT value FROM security WHERE id='founder') AS founder, EXISTS(SELECT 1 FROM security WHERE id='password') AS locked FROM teams WHERE id=? AND EXISTS(SELECT 1 FROM json_each(teams.members) AS m WHERE json_extract(m.value,'$.id')=?)",
        group,
        user.id,
      );
      if (
        info &&
        info.revision === b.revision &&
        b.setup === (!info.locked && JSON.parse(info.founder).id === user.id)
      )
        return send({
          same: true,
          featureTree: true,
          planning: true,
          resources: true,
        });
    }
    const sid = "session-" + token;
    const sessionQuery =
      "SELECT id FROM security WHERE id=? AND value=? AND expiry>?";
    const admin = pat
      ? pat.scope === "admin"
      : !!(token && (await db.one(sessionQuery, sid, user.id, now)));
    const directoryEdit = op === "addMember" || op === "renameGroup";
    if (directoryEdit || op === "adminDirectory") {
      check(
        localAccounts && user.id === "standalone-owner" && admin && !pat,
        "仅独立版站点管理员可管理用户与工作组",
        403,
      );
      if (op === "adminDirectory") {
        const directory = await adminDirectory(db, user, b);
        // A reset or logout on the other local server can revoke this session
        // while the directory is reading accounts and group memberships.
        check(
          await db.one(sessionQuery, sid, user.id, Date.now()),
          "管理员会话已失效，请重新登录",
          403,
        );
        return send(directory);
      }
      check(typeof b.group === "string" && b.group, "请选择工作组");
    }
    let founder = await db.one<{ value: string }>(
      "SELECT value FROM security WHERE id='founder'",
    );
    if (!founder) {
      await db.write(
        "INSERT OR IGNORE INTO security VALUES ('founder',?,0)",
        json(user),
      );
      founder = await db.one<{ value: string }>(
        "SELECT value FROM security WHERE id='founder'",
      );
    }
    check(founder, "站点初始化失败", 500);
    const first = JSON.parse(founder.value) as User;
    const secret = await db.one<{ value: string }>(
      "SELECT value FROM security WHERE id='password'",
    );
    const setup = !secret && user.id === first.id;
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
      const verified = await verifyAdminPassword(
        db,
        user.id,
        b.password,
        secret,
        setup,
        now,
      );
      const session = localAccounts ? uid() + "." + now : uid();
      check(
        await db.write(
          "INSERT INTO security SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM security WHERE id='password' AND value=?)",
          "session-" + session,
          user.id,
          now + adminSession.idle,
          verified,
        ),
        "密码已更新，请重新登录",
        409,
      );
      return send(
        { ok: true },
        200,
        "sx=" +
          session +
          "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" +
          adminSession.idle / 1000 +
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
      const rows = await db.all<{ id: string; name: string; members: string }>(
        "SELECT id,name,members FROM teams ORDER BY rowid",
      );
      return send({
        user,
        admin,
        setup,
        groups: rows
          .map((r) => ({
            id: r.id,
            name: r.name,
            joined: JSON.parse(r.members).some(
              (m: Member) => m.id === user!.id,
            ),
          }))
          .filter((g) => !pat?.personal || g.joined),
      });
    }
    const row = await db.one<{
      revision: number;
      name: string;
      members: string;
      data: string;
      history: string;
      work?: string;
      work_delta?: string | null;
      ledger_ready: number;
      generation: string;
    }>(
      `SELECT *,
         (SELECT count(*)=6 FROM sqlite_master
          WHERE (type='table' AND name IN ('work_heads','work_identities'))
             OR (type='trigger' AND name IN ('index_work_event','move_work_heads','clear_work_heads','remember_work_identities'))
         ) AS ledger_ready,
         coalesce((SELECT value FROM security WHERE id='site-generation'),'') AS generation FROM teams WHERE id=?`,
      group,
    );
    check(row, "组不存在", 404);
    const stored = JSON.parse(row.members);
    const members = publicMembers(stored);
    let me = members.find((m) => m.id === user!.id);
    // This private marker commits with the plan under the same revision check.
    // Older rows have no marker. Never infer the author from a display name.
    type StoredChange = State["history"][number] & {
      confirmation?: { writer: string; revision: number; id: string };
    };
    const data: Data = JSON.parse(row.data),
      history: StoredChange[] = JSON.parse(row.history);
    let action = "",
      next = data;
    if (op === "join" && !me) {
      me = member(user);
      members.push(me);
      action = "加入工作组";
    }
    check(me, "请先选择并加入工作组", 403);
    // During a hosted rollout work_delta (0004) can exist before the
    // backfilled heads and historical identity trigger (0005–0006).
    if (
      row.work_delta !== undefined &&
      !row.ledger_ready &&
      !["versions", "version", "report"].includes(op) &&
      !(["read", "poll"].includes(op) && b.workSummary !== true)
    )
      return send(
        {
          error:
            "台账升级尚未完成，暂时无法处理此操作。请在数据库迁移完成后重试。",
        },
        503,
      );
    if (op === "versions") {
      const { limit, beforeRevision } = b;
      check(
        limit === undefined ||
          (typeof limit === "number" &&
            Number.isInteger(limit) &&
            limit >= 2 &&
            limit <= 200),
        "每页版本数须为 2–200 之间的整数",
      );
      check(
        beforeRevision === undefined ||
          (typeof beforeRevision === "number" &&
            Number.isSafeInteger(beforeRevision) &&
            beforeRevision > 0),
        "版本游标无效",
      );
      const versions = await db.all(
        "SELECT revision, [by], [at], reason FROM plan_versions WHERE team=? AND coalesce((SELECT value FROM security WHERE id='site-generation'),'')=? AND revision<=? ORDER BY revision DESC LIMIT ?",
        group,
        row.generation,
        beforeRevision === undefined
          ? row.revision
          : Math.min(row.revision, beforeRevision - 1),
        limit === undefined ? -1 : limit + 1,
      );
      // Always show the group's first explicit promises, even on later pages.
      // Pin both reads to the revision seen at the start of this request.
      const first = await db.all<{ id: string; baseline: string }>(
        "SELECT node AS id, baseline FROM first_baselines WHERE team=? AND coalesce((SELECT value FROM security WHERE id='site-generation'),'')=? AND revision<=?",
        group,
        row.generation,
        row.revision,
      );
      return send({
        versions: limit === undefined ? versions : versions.slice(0, limit),
        ...(limit === undefined ? {} : { hasMore: versions.length > limit }),
        firstBaselines: Object.fromEntries(
          first.map((v) => [v.id, v.baseline]),
        ),
      });
    }
    if (op === "version") {
      check(
        typeof b.revision === "number" &&
          Number.isSafeInteger(b.revision) &&
          b.revision > 0,
        "快照版本无效",
      );
      check(b.revision <= row.revision, "未找到此版本的计划快照", 404);
      if (b.project !== undefined) {
        check(
          typeof b.project === "string" &&
            /^[a-zA-Z0-9_-]{1,80}$/.test(b.project),
          "项目编号无效",
        );
        const frozen = (
          await readSnapshots(db, group, row, [b.revision], 404)
        ).get(b.revision)!;
        const project = frozen.data.projects.find((p) => p.id === b.project);
        check(project, "所选版本不包含当前项目，请选择其他版本。", 404);
        const owners = new Set<string>();
        for (const feature of containers(project))
          for (const task of feature.tasks) owners.add(task.owner);
        for (const item of project.overheads ?? []) owners.add(item.owner);
        return send({
          projectOwners: frozen.data.people
            .filter((person) => owners.has(person.id))
            .map(({ id, name }) => ({ id, name })),
          data: {
            projects: [project],
            calendar: frozen.data.calendar,
            people: [],
          },
        });
      }
      const version = await db.one<{ data: string }>(
        "SELECT data FROM plan_versions WHERE team=? AND coalesce((SELECT value FROM security WHERE id='site-generation'),'')=? AND revision=?",
        group,
        row.generation,
        b.revision,
      );
      check(version, "未找到此版本的计划快照", 404);
      return send({ data: JSON.parse(version.data) });
    }
    if (
      op === "poll" &&
      sameViewer &&
      row.revision === b.revision &&
      admin === b.admin &&
      setup === b.setup
    )
      return send({
        same: true,
        featureTree: true,
        planning: true,
        resources: true,
      });
    if (op === "invite" || op === "cancelInvite" || op === "inviteStatus") {
      check(localAccounts && admin && !pat, "需本机站点管理员授权", 403);
      check(typeof b.group === "string" && b.group.length > 0, "请选择受邀组");
      const id = "invite-" + group;
      const current = await db.one<{ value: string; expiry: number }>(
        "SELECT value,expiry FROM security WHERE id=? AND expiry>?",
        id,
        now,
      );
      const inviteVersion = current ? await fingerprint(current.value) : "";
      if (op === "inviteStatus")
        return send({ inviteVersion, expiry: current?.expiry ?? 0 });

      check(row.revision === b.revision, "工作组版本已更新", 409);
      const expected =
        op === "invite" && b.inviteVersion === undefined ? "" : b.inviteVersion;
      check(
        (op === "invite" && expected === "") ||
          (typeof expected === "string" && /^[a-f0-9]{64}$/.test(expected)),
        "邀请码签发标记无效",
      );
      const conflict = "工作组或邀请码已更新，请刷新后再操作";
      check(expected === inviteVersion, conflict, 409);
      if (op === "cancelInvite") {
        check(
          current &&
            (await db.write(
              "DELETE FROM security WHERE id=? AND value=? AND expiry>? AND EXISTS(SELECT 1 FROM teams WHERE id=? AND revision=?)",
              id,
              current.value,
              now,
              group,
              row.revision,
            )),
          conflict,
          409,
        );
        return send({ ok: true });
      }
      const code = uid().replaceAll("-", "");
      const value = await fingerprint(code);
      const expiry = now + 86400000;
      check(
        await db.write(
          "INSERT OR REPLACE INTO security SELECT ?,?,? FROM teams WHERE id=? AND revision=? AND COALESCE((SELECT value FROM security WHERE id=? AND expiry>?), '')=?",
          id,
          value,
          expiry,
          group,
          row.revision,
          id,
          now,
          current?.value ?? "",
        ),
        conflict,
        409,
      );
      return send({ code, expiry, inviteVersion: await fingerprint(value) });
    }
    const change = directoryEdit
      ? await prepareDirectoryChange(db, b, row, data, members)
      : undefined;
    if (change) {
      action = change.action;
      if ("added" in change) members.push(change.added);
      else row.name = change.name;
    }
    if (op === "grant") {
      check(admin, "管理员会话已过期，请重新进入", 403);
      const target = members.find((m) => m.id === b.id);
      check(target, "用户不存在");
      check(row.revision === b.revision, "工作组版本已更新", 409);
      const { remove, manager, projects } = b;
      check(
        remove === undefined || typeof remove === "boolean",
        "移除标记无效",
      );
      if (remove === true) {
        check(
          manager === undefined && projects === undefined,
          "移除成员不能同时修改权限",
        );
        check(
          localAccounts &&
            !pat &&
            target.id !== user.id &&
            target.id.startsWith("member-"),
          "只能移除本组的其他普通账号",
          403,
        );
        members.splice(members.indexOf(target), 1);
      } else {
        check(
          manager !== undefined || projects !== undefined,
          "请指定要修改的权限",
        );
        if (manager !== undefined) {
          check(typeof manager === "boolean", "组管理权限应为布尔值");
          target.manager = manager;
        }
        if (projects !== undefined)
          target.projects = projectGrants(data, projects);
      }
      check(
        members.some((m) => m.manager),
        "至少保留一位组管理者",
      );
      action =
        (b.remove === true ? "移除成员 · " : "修改权限 · ") + target.name;
    }
    check(
      [
        "grant",
        "addMember",
        "renameGroup",
        "join",
        "read",
        "poll",
        "preview",
        "batch",
        "save",
        "snapshot",
        "publish",
        "report",
        "bind",
        "progress",
        "accept",
        "verifyEffort",
        "workHistory",
        "logEffort",
        "transition",
      ].includes(op),
      "未知操作",
    );
    // Older open browser tabs cannot build a dependency graph with phase IDs.
    if (
      ["read", "poll", "join"].includes(op) &&
      !pat &&
      b.workSummary === true &&
      b.dependencyTree === true
    ) {
      check(
        b.phaseDependencies === true || !hasPhaseDependencies(data),
        "计划已使用阶段前置，请刷新页面后继续",
        409,
      );
      check(
        b.phaseDeadlines === true || !hasPhaseDeadlines(data),
        "计划已使用阶段截止，请刷新页面后继续",
        409,
      );
    }
    let baselines: State["baselines"];
    if (op === "report")
      return send({
        revision: row.revision,
        ...report(data, b, await resolveBaselines(db, group, row, data)),
      });
    // Check revision before hydrating the ledger. The final conditional
    // write is still required for updates racing this request.
    const planningRequest = ["preview", "batch", "save", "publish"].includes(
      op,
    );
    const scenario =
      op === "publish" || (op === "preview" && b.data !== undefined);
    if (
      planningRequest &&
      (scenario || op !== "preview" || b.revision !== undefined)
    )
      check(
        row.revision === b.revision,
        "工作组版本已更新，请重新读取并预演",
        409,
      );
    const receipt = !!change && b.receipt === true;
    // Legacy clients may echo the entire state. Only the team's persisted
    // bindings, never request fields, identify the reporting account.
    const work =
      row.work === undefined ? undefined : loadWork(row.work, data, stored);
    const summary: LedgerSummary | undefined =
      work &&
      row.work_delta === null &&
      (b.workSummary === true || pat || op === "preview" || op === "batch")
        ? {
            me,
            person: work.links.find((l) => l.account === me.id)?.person,
            readOnly: op === "read" || op === "poll",
            counts: new Map(),
          }
        : undefined;
    if (op === "workHistory")
      check(work && row.work_delta === null, "请先升级数据库以查看台账", 409);
    if (work && row.work_delta !== undefined) {
      check(
        row.work_delta === null && work.events === undefined,
        "台账升级未完成，请核对数据库版本和备份",
        409,
      );
      if (op === "workHistory") {
        check(
          b.viewer === me.id && b.revision === row.revision,
          "账号或工作组已更新，请刷新后核对",
          409,
        );
        const person = work.links.find((l) => l.account === me.id)?.person;
        return send(await readHistoryPage(db, group, row, me, person, b));
      }
      if (!receipt && !(pat && (op === "read" || op === "poll")))
        work.events = await readLedger(db, group, row, summary);
    }
    const existingEvents = work?.events?.length ?? 0;
    let moves: LedgerMove[] = [];
    if (b.restorePlan !== undefined) {
      check(
        op === "save" &&
          b.restorePlan === true &&
          b.restoreDeleted === undefined,
        "恢复计划参数无效",
      );
      check(me.manager && !pat, "整组恢复须由组管理者在网页中操作", 403);
      check(sameViewer && work, "请刷新后核对登录账号与服务版本", 409);
    }
    const workOnly =
      op === "bind" ||
      op === "progress" ||
      op === "logEffort" ||
      op === "verifyEffort";
    if (workOnly || op === "accept" || op === "transition") {
      check(work, "请先升级数据库以启用执行反馈", 409);
      check(sameViewer, "登录账号已切换，请刷新后再操作", 409);
      check(row.revision === b.revision, "工作组版本已更新，请刷新后核对", 409);
      checkStoredPlan(data);
      if (op === "verifyEffort") verifyEffort(work, data, members, me, b, now);
      else next = applyWork(work, data, members, me, op, b, now);
      if (op === "transition") action = work.events!.at(-1)!.action;
      if (op === "accept") action = "验收并登记实际完成";
    } else if (["snapshot", "publish", "save", "batch", "preview"].includes(op))
      checkStoredPlan(data);
    if (op === "snapshot") {
      check(
        me.manager || data.projects.some((p) => me.projects.includes(p.id)),
        "保存评审快照需要项目编辑权限",
        403,
      );
      check(
        b.data === undefined &&
          b.ops === undefined &&
          b.restoreDeleted === undefined,
        "评审快照只记录当前正式计划",
      );
      action = reason(b.reason);
    }
    if (planningRequest) {
      check(
        b.planning === true || (!scenario && !hasPlanningData(data)),
        "请升级客户端后重新读取计划，以保留排期保护、依赖与技能",
        409,
      );
      check(
        b.dependencyTree === true || !hasDependencyTree(data),
        "当前计划使用层级或跨项目依赖，请刷新或升级客户端再保存",
        409,
      );
      check(
        b.phaseDependencies === true || !hasPhaseDependencies(data),
        "当前计划使用阶段前置，请刷新或升级客户端再保存",
        409,
      );
      check(
        b.phaseDeadlines === true || !hasPhaseDeadlines(data),
        "当前计划使用阶段截止，请刷新或升级客户端再保存",
        409,
      );
      const full = op === "save" || scenario;
      const hasStudio = data.projects.some((p) => p.studio);
      check(
        !full || !hasStudio || b.studio === true,
        "计划已有沉浸排期，请刷新或升级客户端后再保存，以保留优先级、批次与固定投入",
        409,
      );
      check(
        b.resources === true || !hasResources(data),
        "计划已使用新版人力和排期，请刷新或升级客户端后重新读取",
        409,
      );
      check(
        b.dualDelivery === true || !hasDualDelivery(data),
        "本组已有双阶段交付或复盘数据，请刷新或升级客户端后重新读取",
        409,
      );
      const protectDetails =
        b.featureTree !== true && b.planning !== true && hasTaskDetails(data);
      check(!full || !protectDetails, taskDetailsUpgrade, 409);
      if (full)
        check(
          b.featureTree === true || (!scenario && !hasTreeData(data)),
          "本组包含多层特性，请升级客户端后重新读取计划再保存",
          409,
        );
      const patched = full ? undefined : batch(data, b.ops, protectDetails);
      const checked = validatePlan(
        full ? b.data : patched,
        b.restorePlan === true ? undefined : data,
      );
      next = checked.data;
      if (patched && hasStudio && b.studio !== true) {
        // Older patch clients can still edit tasks. Reject whole-project
        // replacement or direct layout edits which would lose studio data.
        const layouts = new Map(patched.projects.map((p) => [p.id, p.studio]));
        check(
          data.projects.every(
            (p) => !p.studio || samePlanValue(p.studio, layouts.get(p.id)),
          ),
          "批修改不能覆盖沉浸排期，请升级客户端后重新读取",
          409,
        );
      }
      check(
        b.studio === true ||
          next.projects.every(
            (p) =>
              !p.studio ||
              (!full && data.projects.some((q) => q.id === p.id && q.studio)),
          ),
        "提交沉浸排期需声明 studio: true",
      );
      check(
        b.resources === true || !hasResources(next),
        "使用公共投入、新工作量模式或未分配排期需声明 resources: true",
      );
      authorize(data, next, me);
      check(
        b.dualDelivery === true || !hasDualDelivery(next),
        "双阶段交付与复盘需声明 dualDelivery: true",
      );

      check(
        b.dependencyTree === true || !hasDependencyTree(next),
        "使用层级、跨项目或类型依赖需声明 dependencyTree: true",
      );
      check(
        b.phaseDependencies === true || !hasPhaseDependencies(next),
        "使用阶段前置需声明 phaseDependencies: true",
      );
      check(
        b.phaseDeadlines === true || !hasPhaseDeadlines(next),
        "使用阶段截止需声明 phaseDeadlines: true",
      );
      if (scenario) {
        check(b.ops === undefined, "发布方案请传入完整计划");
        if (op === "publish") action = reason(b.reason);
        try {
          assertPublishedChange(data, next, today());
        } catch (e) {
          check(false, e instanceof Error ? e.message : "方案不能发布");
        }
      } else {
        const issue = phaseChangeProblem(data, next, checked.graph);
        if (issue) check(false, issue);
        protectSchedule(data, next);
        action =
          textPrefix(String(b.action || "更新计划").trim(), 100) || "更新计划";
      }
      if (b.restoreDeleted !== undefined) {
        check(op === "save" && b.restoreDeleted === true, "无效的撤销参数");
        check(b.revision === row.revision, "组版本已更新，无法撤销", 409);
        await restoreGrants(stored, next, members, me, row.revision, b.data);
        action = "撤销项目删除并恢复原授权";
      }
      if (work && !scenario && !b.restorePlan)
        moves = recordPlanFacts(work, data, next, me, now);
      baselines = await protectBaselines(
        db,
        group,
        row,
        data,
        next,
        b.restorePlan === true,
      );
      if (op === "preview")
        return send({ revision: row.revision, ...report(next, b, baselines) });
      if (b.restorePlan === true && work) {
        // Imported IDs may represent other people and tasks, even if every
        // identifier matches. Never import or carry forward private records.
        work.events = [];
        work.links = [];
        work.progress = [];
        action = "恢复组数据";
      } else if (
        op === "save" &&
        (work?.links.length || work?.events?.length) &&
        typeof b.action === "string" &&
        b.action.endsWith("恢复组数据")
      ) {
        // A legacy import has no acknowledgement of the binding reset.
        check(false, "请刷新升级客户端，再确认恢复计划对账号关联的影响", 409);
      }
      if (b.restoreDeleted === undefined) {
        await pruneGrants(data, next, members, me, row.revision + 1);
      }
    }
    if (
      !receipt &&
      !baselines &&
      next.projects.some((p) => p.review?.original || p.review?.baseline)
    )
      baselines = await resolveBaselines(db, group, row, next);
    if (action) {
      if (history[0]?.confirmation) delete history[0].confirmation;
      history.unshift({
        by: user.name + (pat ? " · AI / " + pat.name : ""),
        at: now,
        action,
        ...(typeof writeId === "string"
          ? {
              confirmation: {
                writer: user.id,
                revision: row.revision + 1,
                id: writeId,
              },
            }
          : {}),
      });
      history.splice(100);
    }
    if (change) {
      await commitDirectoryChange(
        db,
        change,
        sid,
        user,
        group,
        row.revision,
        history,
      );
      row.revision++;
      if (receipt) return send({ id: group, revision: row.revision });
    } else if (action || workOnly) {
      // Updating data fires the snapshot trigger. Keep private work outside
      // both public history and snapshots, under the same revision check.
      const updates = ["revision=revision+1"];
      const values: string[] = [];
      if (action) {
        if (op !== "grant" && op !== "join") {
          updates.push("data=?");
          values.push(json(next));
        }
        updates.push("members=?", "history=?");
        values.push(json(members), json(history));
      }
      if (work) {
        check(
          row.work_delta !== undefined,
          "请先升级数据库以启用独立台账",
          409,
        );
        pruneWork(work, next, members);
        const { events, ...feedback } = work;
        const encoded = feedback.links.length ? json(feedback) : "{}";
        if (encoded !== row.work) {
          check(
            enc.encode(encoded).length < 900000,
            "账号绑定与当前反馈超过 900 KB，请精简反馈或分组",
          );
          updates.push("work=?");
          values.push(encoded);
        }
        // 0004 consumes this short-lived delta inside the revision-guarded
        // statement. Neither ledger history nor a client echo is written back.
        const append = events?.slice(existingEvents);
        updates.push("work_delta=?");
        values.push(
          json({
            archive: b.restorePlan === true || undefined,
            moves: moves.length ? moves : undefined,
            append: append?.length ? append : undefined,
          }),
        );
      }
      // All date-sensitive previews share the original studioDay wire field.
      // Check at the last point before writing, including time in transit.
      if (b.studioDay !== undefined) {
        check(
          op === "save" &&
            b.studio === true &&
            typeof b.studioDay === "string" &&
            validDate(b.studioDay),
          "排期核对日期无效",
        );
        check(b.studioDay === today(), "日期已更新，请重新试排", 409);
      }
      check(
        (op === "join" || b.revision === row.revision) &&
          (await db.write(
            `UPDATE teams SET ${updates.join(",")} WHERE id=? AND revision=?`,
            ...values,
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
        applied: (b.ops as unknown[]).length,
        conflicts: conflictReport(next),
      });
    const visible = publicMembers(members);
    const confirmation = history[0]?.confirmation;
    return send({
      id: group,
      name: row.name,
      revision: row.revision,
      me: visible.find((m) => m.id === user!.id),
      members: admin ? visible : [],
      ...(work && !pat
        ? {
            work: visibleWork(
              work,
              visible,
              me,
              b.workSummary === true,
              summary?.counts,
            ),
          }
        : {}),
      projectUndo: true,
      studio: true,
      dualDelivery: true,
      featureTree: true,
      planning: true,
      dependencyTree: true,
      phaseDependencies: true,
      phaseDeadlines: true,
      resources: true,
      ...(localAccounts && admin ? { localAccounts: true } : {}),
      baselines,
      data: next,
      history: history.map(({ by, at, action }) => ({ by, at, action })),
      ...(!pat &&
      confirmation?.writer === user.id &&
      confirmation.revision === row.revision
        ? { confirmedWrite: confirmation.id }
        : {}),
      admin,
      setup,
    });
  } catch (e) {
    if (e instanceof Error && "status" in e && typeof e.status === "number")
      return send({ error: e.message }, e.status);
    return send({ error: "服务暂时不可用，请重试" }, 500);
  }
}
export async function endpoint(
  request: Request,
  db: Store,
  user: User | null,
  localAccounts = false,
) {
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
    localAccounts,
  );
}
