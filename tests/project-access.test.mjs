import test from "node:test";
import assert from "node:assert/strict";
import { sample } from "../src/domain/sample.ts";
import { authorize, validate } from "../src/server/validate.ts";
import {
  pruneGrants,
  publicMembers,
  restoreGrants,
} from "../src/server/projectUndo.ts";
import { fingerprint } from "../src/server/tokens.ts";

const editor = {
  id: "e",
  name: "项目编辑",
  manager: false,
  projects: ["beta"],
};
const manager = { id: "m", name: "组管理", manager: true, projects: [] };
const task = (d) => d.projects[0].features[0].tasks[0];
const reversed = (value) => Object.fromEntries(Object.entries(value).reverse());

function legacy() {
  const data = sample();
  data.calendar = { "2027-01-09": true, "2027-01-11": false };
  task(data).delivery = {
    profile: [0.12, 0.08],
    strategy: "custom",
    unit: "work",
    testDays: 2,
    repair: 0.2,
  };
  return data;
}

test("项目编辑可保存己方改动，其他项目只允许对象键重排", () => {
  const before = legacy();
  const next = validate(before);
  next.calendar = reversed(next.calendar);
  next.projects[1].name += "改名";
  assert.doesNotThrow(() => authorize(before, next, editor));
  const denied = { status: 403 };
  assert.throws(
    () => authorize(before, before, { ...editor, projects: [] }),
    denied,
  );
  for (const change of [
    (d) => task(d).delivery.profile.reverse(),
    (d) => task(d).delivery.profile.pop(),
    (d) => task(d).delivery.testDays++,
    (d) => (task(d).owner = "p1"),
    (d) => (d.calendar["2027-01-09"] = false),
    (d) => d.people.reverse(),
    (d) => (d.people[0].rate = 0.5),
    (d) => d.projects.reverse(),
    (d) => (d.projects[1].id = "other"),
    (d) => d.projects[0].features[0].tasks.reverse(),
  ]) {
    const altered = structuredClone(next);
    change(altered);
    assert.throws(() => authorize(before, altered, editor), denied);
  }
});

test("撤销项目删除时完整核对旧计划，字段顺序不影响恢复原授权", async () => {
  const before = legacy();
  const stored = structuredClone([manager, editor]);
  const removed = structuredClone(before);
  removed.projects.splice(1, 1);
  await pruneGrants(before, removed, stored, manager, 3);
  const members = publicMembers(stored);
  assert.deepEqual(members[1].projects, []);
  const next = validate(before);
  next.calendar = reversed(next.calendar);
  const restore = (data) => restoreGrants(stored, data, members, manager, 3);
  for (const change of [
    (d) => task(d).delivery.profile.reverse(),
    (d) => d.projects.reverse(),
    (d) => delete d.calendar["2027-01-09"],
  ]) {
    const altered = structuredClone(next);
    change(altered);
    await assert.rejects(restore(altered), { status: 400 });
    assert.deepEqual(members[1].projects, []);
  }
  await restore(next);
  assert.deepEqual(members, [manager, editor]);

  // A deletion saved by the previous server still has its original digest.
  stored[0].undoDeletion.original = await fingerprint(JSON.stringify(before));
  const oldMembers = publicMembers(stored);
  const changed = validate(before);
  task(changed).delivery.profile.reverse();
  await assert.rejects(
    restoreGrants(stored, changed, oldMembers, manager, 3, before),
    { status: 400 },
  );
  assert.deepEqual(oldMembers[1].projects, []);
  await restoreGrants(stored, validate(before), oldMembers, manager, 3, before);
  assert.deepEqual(oldMembers, [manager, editor]);
});
