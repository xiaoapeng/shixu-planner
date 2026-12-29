import type { Data, Member, State, User } from "../domain/plan.ts";
import { publicMembers } from "./projectUndo.ts";
import type { Store } from "./service.ts";
import { check } from "./validate.ts";

type Request = Record<string, unknown>;
const common = [
  "op",
  "secure",
  "workSummary",
  "dependencyTree",
  "phaseDependencies",
  "resources",
];
function fields(body: Request, allowed: string[]) {
  check(
    Object.keys(body).every((k) => common.includes(k) || allowed.includes(k)),
    "请只提交所选账号、工作组及对应权限或组名",
  );
}

// Never load password material or complete project plans into the directory.
export async function adminDirectory(db: Store, user: User, body: Request) {
  fields(body, []);
  const users = await db.all<User & { pending: number }>(`
    SELECT json_extract(value,'$.user.id') AS id,
           json_extract(value,'$.user.name') AS name,
           json_extract(value,'$.temporaryUntil') IS NOT NULL AS pending
    FROM security WHERE id LIKE 'account-%' ORDER BY id`);
  const groups = await db.all<{
    id: string;
    name: string;
    revision: number;
    members: string;
    projects: string;
  }>(
    `
    SELECT id,name,revision,members,
        (SELECT json_group_array(json_object('id',json_extract(value,'$.id'),'name',json_extract(value,'$.name')))
         FROM json_each(teams.data,'$.projects')) AS projects
    FROM teams WHERE EXISTS (
        SELECT 1 FROM json_each(teams.members) WHERE json_extract(value,'$.id')=?
    ) ORDER BY rowid`,
    user.id,
  );
  return {
    accounts: users.map(({ id, name, pending }) => ({
      id,
      name,
      pending: !!pending,
    })),
    groups: groups.map(({ members, projects, ...info }) => ({
      ...info,
      projects: JSON.parse(projects),
      members: publicMembers(JSON.parse(members)).map((m) =>
        m.id === user.id ? { ...m, name: user.name } : m,
      ),
    })),
  };
}

export function projectGrants(data: Data, projects: unknown) {
  const available = new Set(data.projects.map((p) => p.id));
  check(
    Array.isArray(projects) &&
      projects.every((id) => typeof id === "string" && available.has(id)) &&
      new Set(projects).size === projects.length,
    "项目授权应为本组有效且不重复的项目编号数组",
  );
  return [...available].filter((id) => projects.includes(id));
}

type Change =
  | { action: string; added: Member }
  | { action: string; name: string };

export async function prepareDirectoryChange(
  db: Store,
  body: Request,
  row: { name: string; revision: number },
  data: Data,
  members: Member[],
): Promise<Change> {
  const { revision, name, id, manager, projects } = body;
  check(
    body.receipt === undefined || body.receipt === true,
    "目录回执参数无效",
  );
  check(revision === row.revision, "工作组版本已更新，请刷新后核对", 409);
  if (body.op === "renameGroup") {
    fields(body, ["group", "revision", "name", "receipt"]);
    check(
      typeof name === "string" &&
        name.trim().length > 0 &&
        name.trim().length <= 40 &&
        !/\p{Cc}/u.test(name),
      "请输入 1–40 字的组名",
    );
    check(name.trim() !== row.name, "组名没有变化");
    return {
      action: "工作组改名 · " + row.name + " → " + name.trim(),
      name: name.trim(),
    };
  }
  fields(body, ["group", "revision", "id", "manager", "projects", "receipt"]);
  check(typeof id === "string" && id.startsWith("member-"), "请选择已注册账号");
  check(
    !members.some((m) => m.id === id),
    "该账号已在组内，请刷新后查看权限",
    409,
  );
  check(typeof manager === "boolean", "请选择组内权限");
  const edit = projectGrants(data, projects);
  check(!manager || !edit.length, "组管理者已可编辑全部项目，无需单独指定项目");
  const user = await db.one<User>(
    `
    SELECT json_extract(value,'$.user.id') AS id,json_extract(value,'$.user.name') AS name
    FROM security WHERE id LIKE 'account-%' AND json_extract(value,'$.user.id')=?`,
    id,
  );
  check(user, "账号不存在，请刷新用户列表");
  const access = manager
    ? "组管理者"
    : edit.length
      ? "可编辑 " + edit.length + " 个项目"
      : "只读";
  return {
    action: "添加成员 · " + user.name + " · " + access,
    added: { ...user, manager, projects: edit },
  };
}

// The same statement checks the session and team revision and mutates only
// metadata. Updating data or work_delta here would fire unrelated triggers.
export async function commitDirectoryChange(
  db: Store,
  change: Change,
  session: string,
  actor: User,
  group: string,
  revision: number,
  history: State["history"],
) {
  const guard =
    "WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM security WHERE id=? AND value=? AND expiry>?)";
  const args = [
    JSON.stringify(history),
    group,
    revision,
    session,
    actor.id,
    Date.now(),
  ];
  if ("added" in change) {
    const m = change.added;
    check(
      await db.write(
        `UPDATE teams SET members=json_insert(members,'$[#]',json(?)),revision=revision+1,history=? ${guard}
      AND EXISTS(SELECT 1 FROM security WHERE id LIKE 'account-%' AND json_extract(value,'$.user.id')=? AND json_extract(value,'$.user.name')=?)`,
        JSON.stringify(m),
        ...args,
        m.id,
        m.name,
      ),
      "会话、账号或工作组已更新，请刷新后核对",
      409,
    );
    return;
  }
  const ok = await db.write(
    `UPDATE OR IGNORE teams SET name=?,revision=revision+1,history=? ${guard}`,
    change.name,
    ...args,
  );
  if (!ok) {
    check(
      !(await db.one(
        "SELECT id FROM teams WHERE name=? AND id<>?",
        change.name,
        group,
      )),
      "组名已存在",
    );
    check(false, "会话或工作组已更新，请刷新后核对", 409);
  }
}
