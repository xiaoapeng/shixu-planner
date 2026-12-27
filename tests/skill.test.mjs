import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { connect } from "../portable/sqlite.mjs";
import { makeServer } from "../portable/server.mjs";
import { handle } from "../src/server/service.ts";

const skill = new URL("../skills/shixu-planner/", import.meta.url);
test("随项目分发完整时序助手，接口文档与网站一致", () => {
  const file = (path) => readFileSync(new URL(path, skill), "utf8");
  assert.match(file("SKILL.md"), /^name: shixu-planner$/m);
  assert.match(file("agents/openai.yaml"), /时序排期助手/);
  assert.match(file("assets/icon.svg"), /<svg/);
  assert.match(file("scripts/client.py"), /SHIXU_TOKEN/);
  assert.equal(file("references/api.md"), file("../../public/api-guide.md"));
});

test("时序助手通过 HTTP 查询、预演、批量提交并核对版本", async (t) => {
  const python = ["python3", "python"].find(
    (name) =>
      spawnSync(name, [
        "-c",
        "import sys; sys.exit(sys.version_info.major != 3)",
      ]).status === 0,
  );
  if (!python) return t.skip("未安装 Python 3");
  const db = connect();
  const user = { id: "test-agent", name: "测试人员" };
  const server = makeServer(db);
  t.after(() => {
    server.close();
    db.close();
  });
  await handle(db, user, { op: "list" }, "");
  const response = await handle(
    db,
    user,
    { op: "mint", scope: "write", days: 1, name: "测试助手" },
    "",
  );
  const { key } = await response.json();
  assert.ok(key);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  function query(body) {
    return new Promise((resolve, reject) => {
      const client = spawn(python, ["scripts/client.py"], {
        cwd: fileURLToPath(skill),
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          PYTHONUTF8: "1",
          SHIXU_URL: "http://127.0.0.1:" + server.address().port,
          SHIXU_TOKEN: key,
        },
        timeout: 10000,
      });
      let output = "",
        error = "";
      client.stdout.setEncoding("utf8").on("data", (s) => (output += s));
      client.stderr.setEncoding("utf8").on("data", (s) => (error += s));
      client.on("error", reject);
      client.on("close", (code) => {
        if (code !== 0) return reject(new Error(error || "客户端退出"));
        try {
          resolve(JSON.parse(output));
        } catch (e) {
          reject(e);
        }
      });
      client.stdin.end(JSON.stringify(body));
    });
  }
  const { groups } = await query({ op: "list" });
  const group = groups[0].id;
  const { revision } = await query({ op: "read", group });
  const ops = [
    {
      op: "set",
      path: ["projects", "alpha", "features", "a", "tasks", "at0", "start"],
      value: "2027-01-06",
    },
  ];
  const preview = await query({ op: "preview", group, ops });
  assert.equal(preview.projects[0].features[0].tasks[0].end, "2027-01-11");
  assert.equal(
    (await query({ op: "batch", group, ops, revision })).revision,
    revision + 1,
  );
  const final = await query({ op: "report", group });
  assert.equal(final.projects[0].features[0].tasks[0].start, "2027-01-06");
  const state = await query({ op: "read", group });
  assert.equal(state.resources, true);
  assert.equal(state.phaseDependencies, true);
  assert.equal(state.phaseDeadlines, true);
  const args = {
    group,
    revision: state.revision,
    resources: true,
    planning: true,
    featureTree: true,
    dependencyTree: true,
    phaseDependencies: true,
    phaseDeadlines: true,
    ops: [
      {
        op: "set",
        path: [
          "projects",
          "alpha",
          "features",
          "a",
          "tasks",
          "at0",
          "predecessors",
        ],
        value: [{ id: "betas0", type: "SS", lag: 0 }],
      },
      {
        op: "set",
        path: ["projects", "alpha", "features", "a", "phaseDeadline"],
        value: { id: "betas3", advance: 1 },
      },
      {
        op: "set",
        path: ["projects", "alpha", "features", "a", "tasks", "at0", "owner"],
        value: "",
      },
      {
        op: "set",
        path: ["projects", "alpha", "overheads"],
        value: [
          {
            id: "watch",
            name: "研发看护",
            owner: "p0",
            scope: "project",
            mode: "fixed",
            days: 2,
          },
        ],
      },
    ],
  };
  const plan = await query({ ...args, op: "preview" });
  assert.equal(plan.projects[0].features[0].tasks[0].end, "2027-01-11");
  assert.deepEqual(plan.projects[0].features[0].phaseDeadline, {
    id: "betas3",
    advance: 1,
  });
  assert.equal(plan.projects[0].overheads[0].days, 2);
  await query({ ...args, op: "batch" });
  assert.deepEqual(
    (await query({ op: "report", group })).projects[0],
    plan.projects[0],
  );
});
