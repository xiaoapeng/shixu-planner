import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { selectTests } from "../scripts/test-changed.mjs";

const all = readdirSync("tests")
  .filter((name) => name.endsWith(".test.mjs"))
  .map((name) => "tests/" + name)
  .sort();
const skill = "tests/skill.test.mjs";

test("变更的单测直接运行，无变更时保持空集", () => {
  assert.deepEqual(selectTests([]).tests, []);
  assert.deepEqual(selectTests(["tests/changed.test.mjs"]).tests, [
    "tests/changed.test.mjs",
  ]);
});

test("领域模块沿间接引用选测，同时检查领域边界与助手", () => {
  const { tests } = selectTests(["src/domain/batchCapacity.ts"]);
  assert.ok(tests.includes("tests/batchCapacity.test.mjs"));
  assert.ok(tests.includes("tests/autoSchedule.test.mjs"));
  assert.ok(tests.includes("tests/architecture.test.mjs"));
  assert.ok(tests.includes(skill));
  assert.ok(tests.length < all.length);
});

test("动态导入与服务端调用链也参与选测", () => {
  const { tests } = selectTests([
    "src/domain/gapCards.ts",
    "src/server/automation.ts",
  ]);
  assert.ok(tests.includes("tests/gapReport.test.mjs"));
  assert.ok(tests.includes("tests/report.test.mjs"));
  assert.ok(tests.includes("tests/api.test.mjs"));
  assert.ok(tests.includes(skill));
  assert.ok(tests.length < all.length);
});

test("助手资源、场景和公开接口文档均触发助手回归", () => {
  for (const file of [
    "skills/shixu-planner/SKILL.md",
    "skills/shixu-planner/scripts/client.py",
    "tests/skill/fixture.mjs",
    "public/api-guide.md",
  ]) {
    const { tests } = selectTests([file]);
    assert.ok(tests.includes(skill), file);
    assert.ok(tests.length < all.length, file);
  }
});

test("界面和一般文档检查直接读取文件的测试，不额外运行助手", () => {
  const { tests } = selectTests([
    "src/ui/navigation.ts",
    "src/ui/App.tsx",
    "app/globals.css",
    "docs/guide.md",
  ]);
  assert.ok(tests.includes("tests/navigation.test.mjs"));
  assert.ok(tests.includes("tests/readme.test.mjs"));
  assert.ok(tests.includes("tests/product-copy.test.mjs"));
  assert.ok(!tests.includes(skill));
});

test("无法获取变更、未知路径、公共配置或删除单测均回退全量", () => {
  for (const changes of [
    null,
    ["src/domain/unknown.ts"],
    ["package.json", "tests/navigation.test.mjs"],
    ["scripts/test-changed.mjs"],
    ["app/chatgpt-auth.ts"],
    ["tests/deleted.test.mjs"],
  ]) {
    assert.deepEqual(selectTests(changes).tests, all);
  }
});

test("隔离目录缺少助手回归时，命令行不能静默成功", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "shixu-changed-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, "tests"));
  writeFileSync(join(cwd, "tests", "other.test.mjs"), "");
  const result = spawnSync(
    process.execPath,
    [resolve("scripts/test-changed.mjs"), "--list"],
    { cwd, encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /缺少 tests\/skill\.test\.mjs/);
});
