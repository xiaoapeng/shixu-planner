import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { unzipSync } from "fflate";
import { tokenOperations } from "../src/server/service.ts";
import { planUnassigned } from "../src/domain/autoSchedule.ts";
import { replay } from "./skill/fixture.mjs";

const skill = new URL("../skills/shixu-planner/", import.meta.url);
const file = (path) => readFileSync(new URL(path, skill), "utf8");
const guide = file("references/api.md");
test("L1 下载的 Skill 仅含一个完整的助手目录，内容与源码逐字节一致", async () => {
  const { skillArchive } = await import("../scripts/skill-archive.mjs");
  const zip = skillArchive();
  const files = unzipSync(zip);
  const paths = [
    "SKILL.md",
    "agents/openai.yaml",
    "assets/icon.svg",
    "references/api.md",
    "scripts/client.py",
  ];
  assert.deepEqual(Object.keys(files).sort(), paths.map((p) => "shixu-planner/" + p));
  for (const path of paths)
    assert.deepEqual(
      Buffer.from(files["shixu-planner/" + path]),
      readFileSync(new URL(path, skill)),
    );
});

const documented = [...guide.matchAll(/^\| (\w+) \|/gm)]
  .map((m) => m[1])
  .filter((op) => op !== "op")
  .sort();

test("L1 随包助手完整，服务端允许的操作与两份公开文档一致", () => {
  assert.match(file("SKILL.md"), /^name: shixu-planner$/m);
  assert.match(file("agents/openai.yaml"), /时序排期助手/);
  assert.match(file("assets/icon.svg"), /<svg/);
  assert.match(file("scripts/client.py"), /SHIXU_TOKEN/);
  assert.equal(guide, file("../../public/api-guide.md"));
  assert.deepEqual(documented, [...tokenOperations].sort());
});

const group = "demo";
const flags = {
  group,
  resources: true,
  planning: true,
  featureTree: true,
  dependencyTree: true,
  phaseDependencies: true,
  phaseDeadlines: true,
  dualDelivery: true,
};
const read = { op: "read", group };
const task = (data) => data.projects[0].features[0].tasks[0];
const set = (path, value) => ({
  op: "set",
  path: ["projects", "alpha", ...path],
  value,
});
const shift = set(["features", "a", "tasks", "at0", "start"], "2027-01-06");

test("L1 全部公开操作经 Python 客户端成功执行，授权、发布和快照可回读", async (t) => {
  const { accounts, passed, output, as } = await replay(t);
  const { admin, other, id } = await accounts();
  const created = await admin({ op: "create", name: "临时组" });
  const { groups } = await admin({ op: "list" });
  assert.ok(groups.some((g) => g.id === created.id && g.joined));
  const joined = await other({ op: "join", group });
  assert.equal(joined.me.id, id);
  assert.deepEqual(joined.me.projects, []);
  const granted = await admin({
    op: "grant",
    group,
    id,
    projects: ["alpha"],
    revision: joined.revision,
  });
  const state = await other(read);
  for (const [name, value] of Object.entries(flags))
    if (name !== "group") assert.equal(state[name], value, name);
  assert.ok(!("work" in state));
  assert.equal(state.revision, granted.revision);
  assert.deepEqual(state.me.projects, ["alpha"]);
  const poll = {
    op: "poll",
    group,
    revision: state.revision,
    viewer: id,
    admin: state.admin,
    setup: state.setup,
  };
  assert.equal((await other(poll)).same, true);
  const snap = await admin({
    op: "snapshot",
    group,
    revision: state.revision,
    reason: "评审前留档",
  });
  assert.equal(snap.revision, state.revision + 1);
  assert.equal((await other(poll)).revision, snap.revision);
  const data = structuredClone(snap.data);
  data.projects[0].name = "临时计划";
  const saved = await admin({
    op: "save",
    ...flags,
    data,
    revision: snap.revision,
    action: "更新名称",
  });
  assert.equal(saved.data.projects[0].name, "临时计划");
  assert.equal(saved.revision, snap.revision + 1);
  const change = {
    ...flags,
    revision: saved.revision,
    ops: [shift],
    action: "调整开工日",
  };
  const preview = await other({ op: "preview", ...change });
  assert.equal(task(preview).end, "2027-01-11");
  assert.equal((await other(read)).revision, saved.revision);
  const batch = await other({ op: "batch", ...change });
  assert.equal(batch.revision, saved.revision + 1);
  const report = await other({ op: "report", group });
  assert.equal(task(report).start, "2027-01-06");
  assert.deepEqual(report.projects, preview.projects);

  const trial = await other(read);
  task(trial.data).profile = [1, 0];
  const args = {
    ...flags,
    data: trial.data,
    revision: trial.revision,
    reason: "调整逐日投入",
  };
  const plan = await other({ op: "preview", ...args });
  assert.equal(task(plan).end, "2027-01-12");
  const published = await other({ op: "publish", ...args });
  assert.equal(published.revision, trial.revision + 1);
  assert.deepEqual(task(published.data).profile, [1, 0]);
  const { versions } = await other({ op: "versions", group });
  assert.equal(versions[0].revision, published.revision);
  assert.equal(versions[0].reason, args.reason);
  const version = (revision) => other({ op: "version", group, revision });
  assert.deepEqual((await version(snap.revision)).data, snap.data);
  assert.deepEqual((await version(published.revision)).data, published.data);

  const minted = await admin(
    { op: "mint", name: "仅查询", scope: "read", days: 1 },
    { saveTo: output },
  );
  assert.equal(minted.saved, true);
  const key = readFileSync(output, "utf8");
  assert.ok(key && !JSON.stringify(minted).includes(key));
  if (process.platform !== "win32")
    assert.equal(statSync(output).mode & 0o777, 0o600);
  const reader = as(key);
  assert.equal((await reader(read)).revision, published.revision);
  const { tokens } = await admin({ op: "tokens" });
  const token = tokens.find((x) => x.name === "仅查询");
  assert.equal(token.scope, "read");
  const revoked = await admin({ op: "revoke", id: token.id });
  assert.ok(!revoked.tokens.some((x) => x.id === token.id));
  await reader(read, { error: /^HTTP 401 / });
  assert.deepEqual([...passed].sort(), documented);
  t.diagnostic(
    "客户端成功调用 " + passed.size + "/" + documented.length + " 个公开操作",
  );
});

test("L2 只预演未指派工作的日期，取消后保留原计划和历史", async (t) => {
  const { query } = await replay(t);
  const before = await query(read);
  const history = await query({ op: "versions", group });
  const project = before.data.projects.find((p) => p.id === "alpha");
  const rows = planUnassigned(before.data, project, {
    today: "2027-01-04",
    from: "2027-01-04",
  });
  assert.deepEqual(
    rows.map((row) => row.id),
    ["dt1", "dt2"],
  );
  const ops = rows.map((row) =>
    set(["features", "d", "tasks", row.id, "start"], row.start),
  );
  const preview = await query({
    op: "preview",
    ...flags,
    ops,
    revision: before.revision,
  });
  const result = preview.projects[0].features.find((f) => f.id === "d");
  assert.deepEqual(
    result.tasks.slice(1).map((x) => [x.owner, x.start, x.end]),
    [
      ["", "2027-01-04", "2027-01-08"],
      ["", "2027-01-04", "2027-01-05"],
    ],
  );
  assert.equal(preview.projects[0].demand.pending.days, 10);
  assert.deepEqual(await query(read), before);
  assert.deepEqual(await query({ op: "versions", group }), history);
});

test("L2 查询成员负荷，保留其他项目占用和全项目需求", async (t) => {
  const { query } = await replay(t);
  const day = "2027-01-11";
  const report = await query({
    op: "report",
    group,
    project: "alpha",
    owner: "p2",
    from: day,
    to: day,
  });
  assert.deepEqual(report.loads, [["p2", day, 1, 2]]);
  const conflict = report.conflicts.find((c) => c.day === day);
  assert.deepEqual(
    conflict.tasks.map(([project]) => project),
    ["alpha", "beta", "gamma"],
  );
  assert.deepEqual(report.projects[0].demand.total, {
    days: 59,
    months: 2.713,
  });
});

test("L2 跨项目阶段约束、未指派与公共投入按同一批次预演并提交", async (t) => {
  const { query } = await replay(t);
  const { revision } = await query(read);
  const first = ["features", "a", "tasks", "at0"];
  const change = {
    ...flags,
    revision,
    action: "调整阶段依赖和看护投入",
    ops: [
      shift,
      set([...first, "predecessors"], [{ id: "betas0", type: "SS", lag: 0 }]),
      set(["features", "a", "phaseDeadline"], { id: "betas3", advance: 1 }),
      set([...first, "owner"], ""),
      set(
        ["overheads"],
        [
          {
            id: "watch",
            name: "研发看护",
            owner: "p0",
            scope: "project",
            mode: "fixed",
            days: 2,
          },
        ],
      ),
    ],
  };
  const plan = await query({ op: "preview", ...change });
  assert.equal(task(plan).end, "2027-01-11");
  assert.deepEqual(plan.projects[0].features[0].phaseDeadline, {
    id: "betas3",
    advance: 1,
  });
  assert.equal(plan.projects[0].overheads[0].days, 2);
  assert.equal(plan.projects[0].demand.total.days, 61);
  assert.equal(plan.projects[0].demand.pending.days, 14);
  const result = await query({ op: "batch", ...change });
  assert.equal(result.applied, change.ops.length);
  assert.deepEqual(
    (await query({ op: "report", group })).projects,
    plan.projects,
  );
});

test("L2 双阶段交付分别对照项目基线，预演改期保留原承诺", async (t) => {
  const { query } = await replay(t);
  const { revision } = await query(read);
  const delivery = {
    repair: 1,
    testDays: 2,
    unit: "work",
    strategy: "parallel",
  };
  const original = await query({
    op: "batch",
    ...flags,
    revision,
    action: "设置双阶段交付",
    ops: [set(["features", "a", "tasks", "at0", "delivery"], delivery)],
  });
  const approved = await query({
    op: "batch",
    ...flags,
    revision: original.revision,
    action: "指定立项基线",
    ops: [
      set(["review"], {
        original: original.revision,
        baseline: original.revision,
      }),
    ],
  });
  const item = task(
    await query({
      op: "preview",
      ...flags,
      revision: approved.revision,
      ops: [shift],
    }),
  );
  assert.equal(item.delivery.releaseBaseline, "2027-01-06");
  assert.equal(item.release, "2027-01-08");
  assert.equal(item.releaseDelta, 2);
  assert.equal(item.baseline, "2027-01-08");
  assert.equal(item.end, "2027-01-12");
  assert.equal(item.delta, 2);
  assert.equal(task(await query({ op: "report", group })).delta, 0);
});

test("L3 拒绝越权、畸形批次与旧版本，重读核实后无重复提交", async (t) => {
  const { accounts, query, as, output, dropNextReply } = await replay(t);
  const { admin, other, id } = await accounts();
  const joined = await other({ op: "join", group });
  const { revision } = await admin({
    op: "grant",
    group,
    revision: joined.revision,
    id,
    projects: ["alpha"],
  });
  const before = await query(read);
  const commit = {
    op: "batch",
    ...flags,
    revision,
    ops: [shift],
    action: "调整开工日",
  };
  const denied = { error: /^HTTP 403 / };
  const stale = { error: /^HTTP 409 / };
  const malformed = { error: /^HTTP 400 / };
  await admin(
    { op: "mint", name: "仅查询", scope: "read", days: 1 },
    { saveTo: output },
  );
  const reader = as(readFileSync(output, "utf8"));
  await reader(commit, denied);
  await other({ op: "tokens" }, denied);
  await admin({ op: "progress", group, revision }, denied);
  const outside = {
    op: "set",
    path: ["projects", "beta", "name"],
    value: "越权修改",
  };
  await other({ ...commit, ops: [shift, outside] }, denied);
  await other({ ...commit, ops: [shift, set(["name"], "")] }, malformed);
  assert.deepEqual(await query(read), before);

  dropNextReply();
  await other(commit, { error: /写入前重新读取版本/ });
  const current = await query(read);
  assert.equal(current.revision, revision + 1);
  assert.equal(task(current.data).start, shift.value);
  const versions = await query({ op: "versions", group });
  await other(commit, stale);
  await query({ ...commit, ops: [{ ...shift, value: "2027-01-07" }] }, stale);
  await query(
    { op: "publish", ...flags, revision, data: before.data, reason: "旧试排" },
    stale,
  );
  assert.deepEqual(await query(read), current);
  assert.deepEqual(await query({ op: "versions", group }), versions);
});

test("L3 客户端拒绝缺少组编号和覆盖已有凭据文件", async (t) => {
  const { accounts, output } = await replay(t);
  const { admin } = await accounts();
  await admin({ op: "read" }, { error: /请指定 group/ });
  const mint = { op: "mint", name: "临时凭据", scope: "read", days: 1 };
  await admin(mint, { error: /SHIXU_TOKEN_OUT/ });
  await admin(mint, { saveTo: output });
  const key = readFileSync(output, "utf8");
  const before = await admin({ op: "tokens" });
  await admin(mint, { error: /SHIXU_TOKEN_OUT/, saveTo: output });
  assert.ok(readFileSync(output, "utf8") === key);
  assert.deepEqual(await admin({ op: "tokens" }), before);
});
