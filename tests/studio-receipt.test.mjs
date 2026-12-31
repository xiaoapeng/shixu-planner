import test from "node:test";
import assert from "node:assert/strict";
import {
  restoredSubmission,
  fitsStorage,
  readDraft,
  remember,
  forgetDraft,
  studioKey,
} from "../src/ui/studio/storage.ts";
import { sample } from "../src/domain/sample.ts";
import { receiptAction } from "../src/ui/studio/receipt.ts";
import {
  rebaseActions,
  replay,
  replayWithSteps,
  recordResult,
  replace,
} from "../src/ui/studio/draft.ts";
import {
  assignmentHistory,
  placementReplay,
} from "../src/ui/studio/assignment.ts";

test("迟到回执按前置到后续列出添加和解除的依赖，保留名称里的标点", () => {
  const labels = { a: "前", b: "前、中", c: "后", d: "中、后" };
  for (const [kind, action] of [
    ["link", "添加依赖"],
    ["unlink", "解除依赖"],
  ]) {
    const pair = (id, target) =>
      receiptAction({ kind, id, target }, (key) => labels[key]);
    assert.equal(pair("a", "d"), action + " · 前 → 「中、后」");
    assert.equal(pair("b", "c"), action + " · 「前、中」 → 后");
  }
  assert.equal(
    receiptAction({ kind: "unlink", id: "a", target: "b" }, (id) =>
      id === "a" ? "平台 / 「甲」 → 乙" : "平台 / 验收",
    ),
    "解除依赖 · 「平台 / 「「甲」」 → 乙」 → 平台 / 验收",
  );
});

test("迟到回执区分两批分人对象，调序和合批仍按清单展示", () => {
  const labels = { a: "前", b: "前、中", c: "后", d: "中、后" };
  const label = (id) => labels[id];
  const assign = (...ids) =>
    receiptAction({ kind: "assign", ids, owner: "p2" }, label);
  assert.equal(assign("a", "d"), "分配负责人 · 前、「中、后」");
  assert.equal(assign("b", "c"), "分配负责人 · 「前、中」、后");
  assert.equal(
    receiptAction({ kind: "priority", id: "a", target: "c" }, label),
    "调整优先级 · 前、后",
  );
  assert.equal(
    receiptAction({ kind: "merge", id: "b", target: "c" }, label),
    "合并批次 · 「前、中」、后",
  );
  assert.equal(
    receiptAction({ kind: "effort", id: "a", days: 0.75 }, label),
    "改工作量为 0.75 人日 · 前",
  );
});

function fixture() {
  const data = sample(),
    p = data.projects[0];
  data.projects = [p];
  p.features = [];
  p.rootTasks = ["a", "b"].map((id) => ({
    id,
    name: id,
    start: "",
    owner: "",
    days: 1,
    rate: 1,
  }));
  p.studio = { order: ["a", "b"], fixed: [], batches: [] };
  const base = { data, revision: 2, pid: p.id, day: "2026-12-30" };
  const before = { id: "group", me: { id: "viewer" }, revision: 2, data };
  const draft = replay(
    base,
    [{ kind: "priority", id: "a", target: "b" }],
    true,
  );
  const attempts = [{ writeId: "test-only", actions: draft.actions }];
  const latest = {
    ...before,
    revision: 3,
    confirmedWrite: "test-only",
    data: replace(data, draft.project),
    history: [{ action: "沉浸排期 · " + p.name }],
  };
  return { base, before, attempts, latest };
}

test("恢复已提交的步骤须匹配本人、组、相邻版本、请求、历史与完整结果", () => {
  const { base, before, attempts, latest } = fixture();
  assert.deepEqual(
    restoredSubmission(base, before, latest, attempts),
    attempts[0],
  );
  for (const delta of [
    { id: "other" },
    { me: { id: "other" } },
    { revision: 4 },
    { confirmedWrite: "other" },
    { history: [] },
    { data: before.data },
  ]) {
    assert.equal(
      restoredSubmission(base, before, { ...latest, ...delta }, attempts),
      undefined,
    );
  }
});

test("同版多笔未确认提交按实际回执核对，不用另一笔的草稿代替", () => {
  const { base, before, attempts, latest } = fixture();
  const other = replay(
    base,
    [{ kind: "assign", ids: ["a"], owner: base.data.people[0].id }],
    true,
  );
  const second = { writeId: "second", actions: other.actions };
  const all = [...attempts, second];
  const receipt = {
    ...latest,
    confirmedWrite: second.writeId,
    data: replace(base.data, other.project),
  };
  for (const list of [all, [...all].reverse()]) {
    assert.deepEqual(
      restoredSubmission(base, before, latest, list),
      attempts[0],
    );
    assert.deepEqual(restoredSubmission(base, before, receipt, list), second);
    assert.equal(
      restoredSubmission(
        base,
        before,
        { ...latest, confirmedWrite: second.writeId },
        list,
      ),
      undefined,
    );
  }
});

function mockStorage(t) {
  const map = new Map();
  const prior = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      setItem: (key, value) => map.set(key, value),
      getItem: (key) => map.get(key),
      removeItem: (key) => map.delete(key),
    },
  });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, "sessionStorage", prior);
    else delete globalThis.sessionStorage;
  });
  return map;
}

test("改单项工作量可恢复并核对回执，重算不能覆盖其他人的估算或曲线", (t) => {
  mockStorage(t);
  const { base, before, latest } = fixture();
  const key = studioKey("viewer", before.id, base.pid);
  const change = { kind: "effort", id: "a", days: 1.25 };
  const draft = replay(base, [change], true);
  const attempt = { writeId: "test-only", actions: draft.actions };
  assert.ok(remember(key, base, draft.actions, [attempt]));
  const restored = readDraft(key, base);
  assert.deepEqual(restored.project, draft.project);
  assert.equal(restored.past[0].project.rootTasks[0].days, 1);
  latest.data = replace(base.data, draft.project);
  assert.deepEqual(
    restoredSubmission(base, before, latest, restored.attempts),
    attempt,
  );
  const actions = rebaseActions(base, restored);
  const rebased = (change) => {
    const remote = structuredClone(base);
    remote.revision++;
    Object.assign(remote.data.projects[0].rootTasks[0], change);
    return replay(remote, actions);
  };
  assert.equal(rebased({ days: 1.25 }).actions.length, 0);
  assert.equal(rebased({ name: "新名" }).project.rootTasks[0].days, 1.25);
  for (const delta of [
    { days: 2 },
    { profile: [0.15] },
    { owner: "p0" },
    { locked: true },
  ])
    assert.throws(() => rebased(delta), /第 1 步/);
});

test("调序后往返改量不会改写其他人的新工作量，保留冲突原步号", () => {
  const { base } = fixture();
  const rank = { kind: "priority", id: "a", target: "b" };
  const change = { kind: "effort", id: "a", days: 2 };
  const remote = structuredClone(base);
  remote.data.projects[0].rootTasks[0].days = 3;
  const rebase = (actions) =>
    replay(remote, rebaseActions(base, replay(base, actions, true)));
  assert.throws(() => rebase([rank, change]), /第 2 步/);
  const result = rebase([rank, change, { ...change, days: 1 }]);
  assert.deepEqual(
    result.actions.map((c) => c.kind),
    ["priority"],
  );
  assert.equal(result.project.rootTasks[0].days, 3);
});

test("两端缩到同一工作量只跳过相同曲线，保留后续调序", () => {
  const { base } = fixture();
  Object.assign(base.data.projects[0].rootTasks[0], {
    days: 2,
    profile: [0.5, 0.75],
  });
  const change = { kind: "effort", id: "a", days: 0.5 };
  const draft = replay(
    base,
    [change, { kind: "priority", id: "a", target: "b" }],
    true,
  );
  const remote = structuredClone(base);
  const a = remote.data.projects[0].rootTasks[0];
  Object.assign(a, { days: 0.5, profile: [0.5] });
  const actions = rebaseActions(base, draft);
  assert.deepEqual(
    replay(remote, actions).actions.map((c) => c.kind),
    ["priority"],
  );
  a.profile = [0.25];
  assert.throws(() => replay(remote, actions), /第 1 步/);
});

test("连续改量已由另一端完成时仅保留后续调序和原步号，撤销不倒退已存工作量", () => {
  const { base } = fixture();
  const change = { kind: "effort", id: "a", days: 2 };
  const rank = { kind: "priority", id: "a", target: "b" };
  for (const middle of [false, true]) {
    const last = { ...change, days: 3 };
    const draft = replay(
      base,
      middle ? [change, rank, last] : [change, last, rank],
      true,
    );
    const commands = rebaseActions(base, draft);
    for (const days of [1, 3]) {
      const latest = structuredClone(base);
      const p = latest.data.projects[0];
      p.name = "远端改名";
      p.rootTasks[0].days = days;
      const past = [];
      const { draft: next, steps } = replayWithSteps(
        latest,
        commands,
        false,
        past,
      );
      assert.equal(next.project.name, p.name);
      assert.equal(next.project.rootTasks[0].days, 3);
      assert.deepEqual(next.project.studio.order, ["b", "a"]);
      assert.equal(next.actions.length, 4 - days);
      if (days === 3) {
        assert.deepEqual(steps, [middle ? 2 : 3]);
        assert.equal(past.length, 1);
        assert.deepEqual(past[0].project, p);
      }
    }
    for (const fields of [
      { days: 2 },
      { days: 4 },
      { days: 3, profile: [0.2] },
      { days: 3, rate: 0.5 },
      { days: 3, owner: "p2" },
      { days: 3, locked: true },
    ]) {
      const latest = structuredClone(base);
      Object.assign(latest.data.projects[0].rootTasks[0], fields);
      assert.throws(() => replay(latest, commands), /第 \d+ 步/);
    }
  }
});

test("中间工作量相同仍需核对，有本人回执时从已确认的步骤后继续", () => {
  const { base } = fixture();
  const edit = { kind: "effort", id: "a", days: 2 };
  const draft = replay(
    base,
    [edit, { kind: "priority", id: "a", target: "b" }, { ...edit, days: 3 }],
    true,
  );
  const latest = structuredClone(base);
  latest.data.projects[0].rootTasks[0].days = 2;
  assert.throws(
    () => replay(latest, rebaseActions(base, draft)),
    /第 3 步.*工作量/,
  );
  assert.equal(latest.data.projects[0].rootTasks[0].days, 2);
  const fromReceipt = replayWithSteps(
    latest,
    rebaseActions(base, draft, 1),
    false,
  );
  assert.deepEqual(fromReceipt.steps, [2, 3]);
  assert.equal(fromReceipt.draft.project.rootTasks[0].days, 3);
});

test("同量缩短再调高须逐日一致，不能把其他人的不同曲线当成已完成", () => {
  for (const initial of [2, 3]) {
    const { base } = fixture();
    const a = base.data.projects[0].rootTasks[0];
    Object.assign(a, { days: initial, profile: [0.5, 0.75] });
    const actions = [0.5, 2].map((days) => ({ kind: "effort", id: "a", days }));
    const local = replay(base, actions, true);
    assert.deepEqual(local.project.rootTasks[0].profile, [0.5]);
    const commands = rebaseActions(base, local);
    const remote = structuredClone(base);
    const task = remote.data.projects[0].rootTasks[0];
    task.days = 2;
    task.profile = [0.5, 0.25];
    assert.throws(() => replay(remote, commands), /工作量/);
    task.profile = [0.5];
    assert.deepEqual(replay(remote, commands).actions, []);
  }
});

test("另一端先改成相同工作量后仍可按余量落位，同组其他项的曲线单独核对", () => {
  const { base } = fixture();
  base.data.calendar = {};
  const p = base.data.projects[0];
  for (const t of p.rootTasks) t.owner = "p2";
  p.studio.batches = [["a", "b"]];
  const move = { kind: "move", ids: ["a", "b"], start: "2027-01-29" };
  const edit = { kind: "effort", id: "a", days: 2 };
  const commands = rebaseActions(base, replay(base, [edit, move], true));
  const remote = structuredClone(base);
  const [a, b] = remote.data.projects[0].rootTasks;
  a.days = 2;
  const past = [];
  const next = replayWithSteps(remote, commands, false, past);
  assert.deepEqual(next.steps, [2]);
  assert.deepEqual(
    next.draft.project.rootTasks.map((t) => t.start),
    ["2027-01-29", "2027-02-02"],
  );
  assert.deepEqual(past[0].project, remote.data.projects[0]);
  b.profile = [0.5];
  assert.throws(() => replay(remote, commands), /第 2 步.*逐日投入/);
  delete b.profile;
  a.profile = [0.25];
  assert.throws(() => replay(remote, commands), /第 1 步.*工作量/);
});

test("连续改量中间操作独立任务，另一端已存最终估算时只重放独立步骤", () => {
  const edit = { kind: "effort", id: "a", days: 2 };
  const day = "2027-01-04";
  for (const start of ["", day])
    for (const middle of [
      { kind: "release", ids: ["b"] },
      { kind: "move", ids: ["b"], start: day },
      { kind: "assign", ids: ["b"], owner: "p2" },
      { kind: "fix", id: "b", owner: "p0", from: day, to: day, rate: 0.23 },
    ]) {
      const { base } = fixture();
      base.data.calendar = {};
      const [a, b] = base.data.projects[0].rootTasks;
      Object.assign(a, { start, owner: "p2" });
      if (middle.kind === "release") b.start = day;
      if (middle.kind !== "assign") b.owner = "p0";
      const local = replay(base, [edit, middle, { ...edit, days: 3 }], true);
      const commands = rebaseActions(base, local);
      const latest = structuredClone(base);
      const p = latest.data.projects[0];
      p.rootTasks[0].days = 3;
      p.name = "新项目名";
      const past = [];
      const { draft, steps } = replayWithSteps(latest, commands, false, past);
      assert.deepEqual(steps, [2]);
      assert.deepEqual(draft.project, { ...local.project, name: p.name });
      assert.deepEqual(
        past.map((d) => d.project),
        [p],
      );
      assert.deepEqual(
        replay(latest, draft.actions, true).project,
        draft.project,
      );
      p.rootTasks[0].days = 2;
      assert.throws(() => replay(latest, commands), /第 3 步.*工作量/);
      p.rootTasks[0].days = 3;
      p.rootTasks[0].profile = [0.35];
      assert.throws(() => replay(latest, commands), /第 1 步.*工作量/);
    }
});

test("两次改量间连同原负责人任务一起选人，重算只保留尚未完成的分人和分组", () => {
  const edit = { kind: "effort", id: "a", days: 2 };
  for (const start of ["", "2027-01-29"])
    for (const ids of [
      ["a", "b"],
      ["b", "a"],
    ]) {
      const { base } = fixture();
      base.data.calendar = {};
      Object.assign(base.data.projects[0].rootTasks[0], { start, owner: "p2" });
      const assign = { kind: "assign", ids, owner: "p2" };
      const local = replay(base, [edit, assign, { ...edit, days: 3 }], true);
      const commands = rebaseActions(base, local);
      const remote = structuredClone(base);
      const p = remote.data.projects[0];
      const [a, b] = p.rootTasks;
      a.days = 3;
      const past = [];
      const merged = replayWithSteps(remote, commands, false, past);
      assert.deepEqual(merged.steps, [2]);
      assert.deepEqual(merged.draft.project, local.project);
      assert.deepEqual(
        merged.draft.project.studio.batches,
        start ? [] : [["a", "b"]],
      );
      assert.deepEqual(
        past.map((d) => d.project),
        [p],
      );
      assert.deepEqual(
        replay(remote, merged.draft.actions, true).project,
        local.project,
      );
      a.days = 2;
      assert.throws(() => replay(remote, commands), /第 3 步.*工作量/);
      a.days = 3;
      a.profile = [0.35];
      assert.throws(() => replay(remote, commands), /第 1 步.*工作量/);
      delete a.profile;
      b.owner = "p2";
      p.studio.batches = start ? [] : [["a", "b"]];
      const done = replayWithSteps(remote, commands);
      assert.deepEqual(done.steps, []);
      assert.deepEqual(done.draft.project, p);
      assert.deepEqual(
        replayWithSteps(remote, rebaseActions(base, local, 1)).steps,
        [],
      );
      for (const difference of [
        { days: 2 },
        { rate: 0.5 },
        { profile: [0.35] },
      ]) {
        const other = structuredClone(remote);
        Object.assign(other.data.projects[0].rootTasks[1], difference);
        assert.throws(
          () => replay(other, commands),
          /第 2 步.*b.*工作量或逐日投入/,
        );
      }
      if (!start) {
        p.studio.batches = [];
        assert.throws(() => replay(remote, commands), /第 2 步.*分组/);
      }
    }
});

test("共同选人后再改派，只对另一端实际指定的负责人要求重新核对", () => {
  const { base } = fixture();
  base.data.calendar = {};
  Object.assign(base.data.projects[0].rootTasks[0], {
    owner: "p2",
    start: "2027-01-04",
  });
  base.data.projects[0].rootTasks[1].owner = "p1";
  const edit = { kind: "effort", id: "a", days: 2 };
  const assign = { kind: "assign", ids: ["a", "b"], owner: "p2" };
  const remote = structuredClone(base);
  const [a, b] = remote.data.projects[0].rootTasks;
  a.days = 3;
  b.owner = "p2";
  for (const id of ["a", "b"])
    for (const tail of [
      { kind: "assign", ids: [id], owner: "p0" },
      { kind: "release", ids: [id] },
    ]) {
      const local = replay(
        base,
        [edit, assign, { ...edit, days: 3 }, tail],
        true,
      );
      const commands = rebaseActions(base, local);
      if (id === "b") {
        assert.throws(() => replay(remote, commands), /负责人/);
      } else {
        const merged = replayWithSteps(remote, commands);
        assert.deepEqual(merged.steps, [4]);
        assert.deepEqual(merged.draft.project, local.project);
      }
    }
});

test("待排项先分人后改量，另一端已完成相同分配与估算时只保留后续调序", () => {
  for (const start of ["", "2027-01-04"])
    for (const ids of [["b"], ["a", "b"]]) {
      const { base } = fixture();
      const p = base.data.projects[0];
      Object.assign(p.rootTasks[0], { owner: "p2", start });
      p.rootTasks.push(
        ...["c", "d"].map((id) => ({ ...p.rootTasks[1], id, name: id })),
      );
      p.studio.order.push("c", "d");
      const assign = { kind: "assign", ids, owner: "p2" };
      const edit = { kind: "effort", id: "b", days: 2 };
      const rank = { kind: "priority", id: "c", target: "d" };
      const local = replay(
        base,
        [assign, edit, { ...edit, days: 3 }, rank],
        true,
      );
      const commands = rebaseActions(base, local);
      const remote = structuredClone(base);
      const latest = remote.data.projects[0];
      const b = latest.rootTasks[1];
      Object.assign(b, { owner: "p2", days: 3 });
      if (ids.length > 1 && !start) latest.studio.batches = [["a", "b"]];
      const past = [];
      const merged = replayWithSteps(remote, commands, false, past);
      assert.deepEqual(merged.steps, [4]);
      assert.deepEqual(merged.draft.project, local.project);
      assert.deepEqual(
        past.map((d) => d.project),
        [latest],
      );
      for (const different of [
        { days: 2 },
        { days: 4 },
        { profile: [0.5] },
        { owner: "p0" },
        { start: "2027-01-08" },
        { rate: 0.5 },
      ]) {
        const other = structuredClone(remote);
        Object.assign(other.data.projects[0].rootTasks[1], different);
        assert.throws(() => replay(other, commands), /未完成/);
      }
    }
});

test("先改量再给待排项分人，已保存同一结果时仅重放后续调序", () => {
  for (const owner of ["", "p1"])
    for (const grouped of [false, true]) {
      const { base } = fixture();
      const p = base.data.projects[0];
      p.rootTasks[0].owner = "p2";
      p.rootTasks[1].owner = owner;
      p.rootTasks.push(
        ...["c", "d"].map((id) => ({ ...p.rootTasks[1], id, name: id })),
      );
      p.studio.order.push("c", "d");
      const assign = {
        kind: "assign",
        ids: grouped ? ["a", "b"] : ["b"],
        owner: "p2",
      };
      const edit = { kind: "effort", id: "b", days: 2 };
      const final = { ...edit, days: 3 };
      const rank = { kind: "priority", id: "c", target: "d" };
      for (const actions of [
        [edit, assign],
        [edit, final, assign],
        [edit, assign, final],
        [edit, final, assign, { ...edit, days: 4 }],
      ]) {
        const local = replay(base, [...actions, rank], true);
        const commands = rebaseActions(base, local);
        const remote = structuredClone(base);
        const latest = remote.data.projects[0];
        const lastEdit = actions.findLastIndex(
          (action) => action.kind === "effort",
        );
        Object.assign(latest.rootTasks[1], {
          owner: "p2",
          days: actions[lastEdit].days,
        });
        if (grouped) latest.studio.batches = [["a", "b"]];
        const past = [];
        const merged = replayWithSteps(remote, commands, false, past);
        assert.deepEqual(merged.steps, [actions.length + 1]);
        assert.deepEqual(merged.draft.project, local.project);
        assert.deepEqual(
          past.map((d) => d.project),
          [latest],
        );
        for (const different of [
          { days: 1 },
          { days: 5 },
          { owner: "p0" },
          { start: "2027-01-08" },
          { profile: [0.35] },
          { rate: 0.5 },
          { lineage: "other" },
        ]) {
          const other = structuredClone(remote);
          Object.assign(other.data.projects[0].rootTasks[1], different);
          assert.throws(() => replay(other, commands), /第 1 步/);
        }
        const locked = structuredClone(remote);
        locked.data.projects[0].rootTasks[1].locked = true;
        assert.throws(
          () => replay(locked, commands),
          new RegExp(`第 ${lastEdit + 1} 步.*已锁定`),
        );
        if (grouped) {
          const changed = structuredClone(remote);
          changed.data.projects[0].studio.batches = [];
          assert.throws(() => replay(changed, commands), /分组/);
        }
        if (actions.length > 2) {
          const midway = structuredClone(remote);
          midway.data.projects[0].rootTasks[1].days = 2;
          assert.throws(() => replay(midway, commands), /中间/);
        }
      }
    }
});

test("待排项两次改量间分人，另一端只存最终估算时保留分人与调序", () => {
  for (const owner of ["", "p1"])
    for (const grouped of [false, true])
      for (const trim of [false, true]) {
        const { base } = fixture();
        const p = base.data.projects[0];
        const [a, b] = p.rootTasks;
        a.owner = "p2";
        b.owner = owner;
        if (trim) b.profile = [0.15, 0.65, 0.2];
        p.rootTasks.push(...["c", "d"].map((id) => ({ ...a, id, name: id })));
        p.studio.order.push("c", "d");
        const edit = { kind: "effort", id: "b", days: trim ? 0.15 : 2 };
        const assign = {
          kind: "assign",
          ids: grouped ? ["a", "b"] : ["b"],
          owner: "p2",
        };
        const final = { ...edit, days: trim ? 0.8 : 3 };
        const rank = { kind: "priority", id: "c", target: "d" };
        const local = replay(base, [edit, assign, final, rank], true);
        const commands = rebaseActions(base, local);
        const remote = structuredClone(base);
        const latest = remote.data.projects[0];
        latest.rootTasks[1].days = final.days;
        if (trim) latest.rootTasks[1].profile = [0.15];
        const past = [];
        const merged = replayWithSteps(remote, commands, false, past);
        assert.deepEqual(merged.steps, [2, 4]);
        assert.deepEqual(merged.draft.project, local.project);
        assert.deepEqual(past.map((d) => d.project), [
          latest,
          replay(remote, [assign], true).project,
        ]);
        assert.deepEqual(
          replay(remote, merged.draft.actions, true).project,
          local.project,
        );
        for (const change of [
          { owner: "p0" },
          { days: edit.days },
          { profile: [0.1] },
          { rate: 0.5 },
          { start: "2027-01-08" },
          { locked: true },
        ]) {
          const conflict = structuredClone(remote);
          Object.assign(conflict.data.projects[0].rootTasks[1], change);
          assert.throws(() => replay(conflict, commands), /未完成/);
        }
      }
});

test("连续核对已完成的分人和改量只读取一次布局和任务树，实际改派后重新核对", () => {
  const { base } = fixture();
  const p = base.data.projects[0];
  const extra = [..."cdefgh"].map((id) => ({ ...p.rootTasks[0], id, name: id }));
  p.rootTasks.push(...extra);
  p.studio.order.push(...extra.map((t) => t.id));
  const assign = (ids, owner) => ({ kind: "assign", ids, owner });
  const saved = [..."abcdef"].map((id) => assign([id], "p2"));
  const local = replay(base, saved, true);
  const commands = rebaseActions(base, local);
  const remote = structuredClone(base);
  const latest = structuredClone(local.project);
  remote.data.projects[0] = latest;
  let dependencies = 0;
  let names = 0;
  remote.data.projects.push({
    ...p,
    id: "outside",
    phases: [],
    marks: [],
    overhead: [],
    studio: undefined,
    rootTasks: [
      {
        ...p.rootTasks[0],
        id: "external",
        get predecessors() {
          dependencies++;
          return undefined;
        },
      },
    ],
  });
  Object.defineProperty(latest.rootTasks[7], "name", {
    get() {
      names++;
      return "h";
    },
  });
  function reads(steps) {
    dependencies = names = 0;
    assert.deepEqual(replay(remote, steps).actions, []);
    return { dependencies, names };
  }
  const single = reads(commands.slice(0, 1));
  assert.deepEqual(reads(commands), single);
  const estimates = [..."abcdef"].map((id) => ({ kind: "effort", id, days: 2 }));
  const estimated = replay(base, [...saved, ...estimates], true);
  const review = rebaseActions(base, estimated);
  for (const task of latest.rootTasks.slice(0, 6)) task.days = 2;
  assert.deepEqual(reads(review), single);
  latest.rootTasks[5].locked = true;
  assert.throws(() => replay(remote, review), /第 12 步.*已锁定/);
  delete latest.rootTasks[5].locked;
  for (const task of latest.rootTasks.slice(0, 6)) task.days = 1;
  const group = ["g", "h"];
  const draft = replay(
    base,
    [...saved, assign(group, "p2"), assign(group, "p0")],
    true,
  );
  const merged = replayWithSteps(remote, rebaseActions(base, draft), false);
  assert.deepEqual(merged.steps, [7, 8]);
  assert.deepEqual(merged.draft.project, draft.project);
  latest.rootTasks[5].owner = "p1";
  assert.throws(() => replay(remote, commands), /第 6 步.*负责人/);
});

test("连续执行待排改派沿用最新分组，不逐步扫描外项目，已排改派仍核对余量", () => {
  const { base } = fixture();
  base.data.calendar = {};
  const p = base.data.projects[0];
  const start = "2027-01-04";
  p.rootTasks.push({
    ...p.rootTasks[0],
    id: "c",
    name: "c",
    start,
    owner: "p0",
  });
  p.studio.order.push("c");
  const assign = (ids, owner) => ({ kind: "assign", ids, owner });
  const commands = [
    assign(["a"], "p0"),
    assign(["b"], "p0"),
    assign(["a", "b"], "p1"),
    assign(["a", "b"], "p2"),
    { kind: "effort", id: "b", days: 2 },
  ];
  const local = replay(base, commands, true);
  const steps = rebaseActions(base, local);
  const remote = structuredClone(base);
  let reads = 0;
  remote.data.projects.push({
    ...p,
    id: "outside",
    phases: [],
    marks: [],
    studio: undefined,
    rootTasks: [
      {
        ...p.rootTasks[0],
        id: "other",
        owner: "p2",
        start,
        days: 0.6,
        get predecessors() {
          reads++;
          return undefined;
        },
      },
    ],
  });
  replay(remote, steps.slice(0, 1));
  const single = reads;
  reads = 0;
  const past = [];
  const result = replay(remote, steps, false, past);
  assert.deepEqual(result.project, local.project);
  assert.deepEqual(past.map(({ project }) => project.studio.batches), [
    [],
    [],
    [],
    [["a", "b"]],
    [["a", "b"]],
  ]);
  assert.equal(reads, single);
  const mixed = [...commands, { ...assign(["c"], "p2"), refit: true }];
  const moved = replay(remote, rebaseActions(base, replay(base, mixed, true)));
  assert.deepEqual(moved.project.rootTasks[2].profile, [0.4]);
  assert.deepEqual(moved.project.studio.batches, [["a", "b"]]);
  assert.equal(remote.data.projects[0].rootTasks[0].owner, "");
  remote.data.projects[0].rootTasks[1].skills = [{ name: "测试", level: 3 }];
  assert.throws(() => replay(remote, steps), /第 2 步.*测试/);
});

test("复用布局核对相同估算时逐项检查冻结、固定投入、完成状态和逐日曲线", () => {
  const { base } = fixture();
  base.data.calendar = {};
  const day = "2027-01-04";
  Object.assign(base.data.projects[0].rootTasks[1], { start: day, owner: "p2" });
  const edits = ["a", "b"].map((id) => ({ kind: "effort", id, days: 2 }));
  const local = replay(base, edits, true);
  const commands = rebaseActions(base, local);
  const remote = structuredClone(base);
  const latest = remote.data.projects[0];
  for (const task of latest.rootTasks) task.days = 2;
  assert.deepEqual(replay(remote, commands).actions, []);
  latest.freezeUntil = day;
  assert.throws(() => replay(remote, commands), /第 2 步.*冻结/);
  delete latest.freezeUntil;
  latest.studio.fixed = [{ id: "b", from: day, to: "2027-01-05", rate: 1 }];
  assert.throws(() => replay(remote, commands), /第 2 步.*固定投入/);
  latest.studio.fixed = [];
  latest.rootTasks[1].actual = day;
  assert.throws(() => replay(remote, commands), /第 2 步.*已完成/);
  delete latest.rootTasks[1].actual;
  latest.rootTasks[1].profile = [0.5];
  assert.throws(() => replay(remote, commands), /第 2 步.*工作量/);
  delete latest.rootTasks[1].profile;
  assert.deepEqual(replay(remote, commands).actions, []);
});

test("待排项两次改量之间连续改派，保留所有未保存的分人及原步骤号", () => {
  for (const owners of [
    ["p0", "p2"],
    ["p0", "p1", "p2"],
    ["p0", "p1", "p0", "p2"],
  ]) {
    const { base } = fixture();
    const p = base.data.projects[0];
    p.rootTasks.push(...["c", "d"].map((id) => ({ ...p.rootTasks[0], id })));
    p.studio.order.push("c", "d");
    const edit = (days) => ({ kind: "effort", id: "b", days });
    const assign = (owner) => ({ kind: "assign", ids: ["b"], owner });
    const actions = [
      edit(2),
      ...owners.map(assign),
      edit(3),
      { kind: "priority", id: "c", target: "d" },
    ];
    const local = replay(base, actions, true);
    const commands = rebaseActions(base, local);
    const remote = structuredClone(base);
    remote.data.projects[0].rootTasks[1].days = 3;
    const past = [];
    const merged = replayWithSteps(remote, commands, false, past);
    assert.deepEqual(merged.steps, [
      ...owners.map((_, i) => i + 2),
      actions.length,
    ]);
    assert.deepEqual(merged.draft.project, local.project);
    assert.deepEqual(
      past.map(({ project }) => {
        const b = project.rootTasks[1];
        return [b.owner, b.days, b.start];
      }),
      ["", ...owners].map((owner) => [owner, 3, ""]),
    );
    assert.deepEqual(
      replay(remote, merged.draft.actions, true).project,
      local.project,
    );
    for (const change of [
      { owner: "p0" },
      { owner: "p1" },
      { days: 2 },
      { profile: [0.7] },
      { start: "2027-01-08" },
    ]) {
      const conflict = structuredClone(remote);
      Object.assign(conflict.data.projects[0].rootTasks[1], change);
      assert.throws(() => replay(conflict, commands), /未完成/);
    }
    const placed = actions.toSpliced(2, 0, {
      kind: "move",
      ids: ["b"],
      start: "2027-01-08",
    });
    const withDates = replay(base, placed, true);
    assert.throws(
      () => replay(remote, rebaseActions(base, withDates)),
      /第 1 步.*工作量/,
    );
  }
});

test("待排项连续改派后两端结果相同，只撤销未提交的调序", () => {
  for (const ids of [["b"], ["a", "b"]]) {
    const { base } = fixture();
    const p = base.data.projects[0];
    p.rootTasks.push(...["c", "d"].map((id) => ({ ...p.rootTasks[0], id })));
    p.studio.order.push("c", "d");
    p.rootTasks[1].profile = [0.15, 0.65, 0.2];
    const assign = (owner) => ({ kind: "assign", ids, owner });
    const edit = (days) => ({ kind: "effort", id: "b", days });
    const rank = { kind: "priority", id: "c", target: "d" };
    for (const actions of [
      [edit(0.15), assign("p0"), assign("p2")],
      [assign("p0"), assign("p2"), edit(0.15)],
      [edit(0.15), assign("p0"), assign("p2"), edit(0.8)],
      [assign("p0"), edit(0.15), assign("p1"), edit(0.8), assign("p2")],
    ]) {
      const local = replay(base, [...actions, rank], true);
      const commands = rebaseActions(base, local);
      const remote = structuredClone(base);
      const latest = replay(base, actions, true).project;
      remote.data.projects[0] = latest;
      const past = [];
      const merged = replayWithSteps(remote, commands, false, past);
      assert.deepEqual(merged.steps, [actions.length + 1]);
      assert.deepEqual(merged.draft.project, local.project);
      assert.deepEqual(past.map((d) => d.project), [latest]);
      for (const change of [
        { owner: "p0" },
        { days: 0.5 },
        { profile: [0.1] },
        { start: "2027-01-08" },
        { locked: true },
      ]) {
        const conflict = structuredClone(remote);
        Object.assign(conflict.data.projects[0].rootTasks[1], change);
        assert.throws(() => replay(conflict, commands), /未完成/);
      }
      if (ids.length === 2) {
        const split = structuredClone(remote);
        split.data.projects[0].studio.batches = [];
        assert.throws(() => replay(split, commands), /未完成/);
        const peer = structuredClone(remote);
        peer.data.projects[0].rootTasks[0].rate = 0.5;
        assert.throws(() => replay(peer, commands), /未完成/);
      }
    }
  }
});

test("待排项多次改派之间的独立操作继续按原步骤重放", () => {
  const { base } = fixture();
  const p = base.data.projects[0];
  p.rootTasks.push(...["c", "d"].map((id) => ({ ...p.rootTasks[0], id })));
  p.studio.order.push("c", "d");
  p.rootTasks[2].owner = "p0";
  const assign = (owner) => ({ kind: "assign", ids: ["a", "b"], owner });
  const remote = structuredClone(base);
  remote.data.projects[0] = replay(base, [assign("p2")], true).project;
  for (const middle of [
    { kind: "priority", id: "c", target: "d" },
    { kind: "assign", ids: ["c"], owner: "p1" },
    { kind: "move", ids: ["c"], start: "2027-01-08" },
    { kind: "release", ids: ["c"] },
    { kind: "link", id: "c", target: "d" },
    {
      kind: "fix",
      id: "c",
      owner: "p0",
      rate: 0.25,
      from: "2027-01-04",
      to: "2027-01-06",
    },
  ]) {
    const local = replay(base, [assign("p0"), middle, assign("p2")], true);
    const past = [];
    const merged = replayWithSteps(
      remote,
      rebaseActions(base, local),
      false,
      past,
    );
    assert.deepEqual(merged.steps, [2]);
    assert.deepEqual(merged.draft.project, local.project);
    assert.deepEqual(past.map((d) => d.project), [remote.data.projects[0]]);
  }
});

test("改派只完成部分选区、选中中途负责人或旧记录损坏时不能跳步", () => {
  const { base } = fixture();
  const p = base.data.projects[0];
  p.rootTasks.push({ ...p.rootTasks[0], id: "c" });
  p.studio.order.push("c");
  const assign = (owner, ids = ["a", "c"]) => ({ kind: "assign", ids, owner });
  const remote = structuredClone(base);
  remote.data.projects[0].rootTasks[0].owner = "p2";
  for (const ids of [["a"], ["a", "c"]]) {
    const partial = replay(base, [assign("p0"), assign("p2", ids)], true);
    assert.throws(() => replay(remote, rebaseActions(base, partial)), /第 1 步/);
  }
  const commands = rebaseActions(
    base,
    replay(base, [assign("p0"), assign("p1"), assign("p2")], true),
  );
  const [a, , c] = remote.data.projects[0].rootTasks;
  a.owner = c.owner = "p1";
  assert.throws(() => replay(remote, commands), /未完成/);
  a.owner = c.owner = "p2";
  assert.deepEqual(replay(remote, commands).actions, []);
  commands[1].result = "[[]]";
  assert.throws(() => replay(remote, commands), /无法识别分人记录/);
});

test("待排项临时改派后换回原人，另一端只完成相同分组时保留独立调序", () => {
  const { base } = fixture();
  const p = base.data.projects[0];
  p.rootTasks.push(...["c", "d"].map((id) => ({ ...p.rootTasks[0], id })));
  p.studio.order.push("c", "d");
  for (const task of p.rootTasks) task.owner = "p2";
  const assign = (owner) => ({ kind: "assign", ids: ["a", "b"], owner });
  const rank = { kind: "priority", id: "c", target: "d" };
  for (const changes of [[assign("p2")], [assign("p0"), assign("p2")]]) {
    const local = replay(base, [...changes, rank], true);
    const commands = rebaseActions(base, local);
    for (const group of [["a", "b"], ["b", "a"]]) {
      const remote = structuredClone(base);
      const latest = remote.data.projects[0];
      latest.studio.batches = [group];
      latest.studio.order = [...group, "c", "d"];
      const past = [];
      const merged = replayWithSteps(remote, commands, false, past);
      assert.deepEqual(merged.steps, [changes.length + 1]);
      assert.deepEqual(merged.draft.project, replay(remote, [rank], true).project);
      assert.deepEqual(past.map((d) => d.project), [latest]);
    }
    const other = structuredClone(base);
    other.data.projects[0].studio.batches = [["b", "c"]];
    assert.throws(() => replay(other, commands), /第 1 步/);
    const unapplied = replay(base, commands);
    assert.deepEqual(unapplied.project, local.project);
  }
});

test("临时改派中调整组内或整组优先级，已合组时只重放尚未完成的调序", () => {
  const { base } = fixture();
  const p = base.data.projects[0];
  p.rootTasks.push(...["c", "d", "e"].map((id) => ({ ...p.rootTasks[0], id })));
  p.studio.order.push("c", "d", "e");
  for (const t of p.rootTasks) t.owner = "p2";
  const assign = (ids, owner) => ({ kind: "assign", ids, owner });
  const last = { kind: "priority", id: "d", target: "e" };
  for (const target of ["b", "c"]) {
    const rank = { kind: "priority", id: "a", target };
    const ids = target === "b" ? ["b", "a"] : ["a", "b"];
    const local = replay(
      base,
      [assign(["a", "b"], "p0"), rank, assign(ids, "p2"), last],
      true,
    );
    const actions = rebaseActions(base, local);
    for (const ranked of [false, true]) {
      const remote = structuredClone(base);
      const done = [assign(["a", "b"], "p2")];
      if (ranked) done.push(rank);
      remote.data.projects[0] = replay(base, done, true).project;
      const past = [];
      const merged = replayWithSteps(remote, actions, false, past);
      assert.deepEqual(merged.steps, ranked ? [4] : [2, 4]);
      assert.deepEqual(merged.draft.project, local.project);
      assert.deepEqual(past[0].project, remote.data.projects[0]);
      assert.ok(
        past.every(({ project }) =>
          project.rootTasks.every((task) => task.owner === "p2"),
        ),
      );
      const changed = structuredClone(remote);
      const { studio } = changed.data.projects[0];
      studio.batches = [studio.order.slice(0, 3)];
      assert.throws(() => replay(changed, actions), /第 1 步/);
      if (!ranked) {
        const conflict = structuredClone(remote);
        const project = conflict.data.projects[0];
        if (target === "b") {
          project.rootTasks[1].predecessors = [{ id: "a", type: "FS", lag: 0 }];
          assert.throws(() => replay(conflict, actions), /第 2 步.*前置/);
        } else {
          project.studio.batches.push(["c", "d"]);
          assert.throws(() => replay(conflict, actions), /第 2 步.*批次成员/);
        }
      }
    }
  }
});

test("两次待排改派之间的依赖逐条核对，保留原步骤、反向调序确认和撤销", () => {
  for (const change of ["link", "unlink", "reverse"]) {
    const { base } = fixture();
    const p = base.data.projects[0];
    p.rootTasks.push(...["c", "d"].map((id) => ({ ...p.rootTasks[0], id })));
    p.studio.order.push("c", "d");
    p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
    const edge = { id: "b", type: "FS", lag: 0 };
    if (change === "unlink") p.rootTasks[2].predecessors = [edge];
    const reverse = change === "reverse";
    const link = {
      kind: change === "unlink" ? "unlink" : "link",
      id: "b",
      target: reverse ? "a" : "c",
    };
    const assign = (owner, ids = ["a", "b"]) => ({
      kind: "assign",
      ids,
      owner,
    });
    const last = { kind: "priority", id: "c", target: "d" };
    const local = replay(
      base,
      [
        assign("p0"),
        link,
        assign("p2", reverse ? ["b", "a"] : ["a", "b"]),
        last,
      ],
      true,
    );
    const actions = rebaseActions(base, local);
    for (const linked of [false, true]) {
      const remote = structuredClone(base);
      const done = [assign("p2")];
      if (linked) done.push(link);
      remote.data.projects[0] = replay(base, done, true).project;
      const past = [];
      const result = replayWithSteps(remote, actions, false, past);
      assert.deepEqual(result.steps, linked ? [4] : [2, 4]);
      assert.deepEqual(result.draft.project, local.project);
      assert.deepEqual(past[0].project, remote.data.projects[0]);
      assert.deepEqual(
        result.draft.linkReview?.map((item) => item.step),
        reverse && !linked ? [2, 2] : undefined,
      );
    }
    const conflict = structuredClone(base);
    const latest = conflict.data.projects[0];
    latest.studio.batches = [["a", "b"]];
    latest.rootTasks[reverse ? 0 : 2].predecessors = [
      { ...edge, type: "SS", lag: 5 },
    ];
    if (reverse) latest.studio.order = [..."bacd"];
    assert.throws(() => replay(conflict, actions), /第 2 步.*依赖/);
  }
});

test("在临时负责人名下改量再换回原人，重算撤销不会恢复临时人选", () => {
  for (const grouped of [false, true])
    for (const trim of [false, true]) {
      const { base } = fixture();
      const p = base.data.projects[0];
      p.rootTasks.push(...["c", "d"].map((id) => ({ ...p.rootTasks[0], id })));
      p.studio.order.push("c", "d");
      const [a, b] = p.rootTasks;
      a.owner = b.owner = "p2";
      if (grouped) p.studio.batches = [["a", "b"]];
      if (trim) b.profile = [0.15, 0.65, 0.2];
      const ids = grouped ? ["a", "b"] : ["b"];
      const assign = (owner) => ({ kind: "assign", ids, owner });
      const edit = { kind: "effort", id: "b", days: trim ? 0.15 : 2 };
      const rank = { kind: "priority", id: "c", target: "d" };
      const actions = [assign("p0"), edit, assign("p2"), rank];
      const local = replay(base, actions, true);
      const commands = rebaseActions(base, local);
      for (const saved of [true, false]) {
        const remote = structuredClone(base);
        if (saved) remote.data.projects[0] = replay(base, [edit], true).project;
        const past = [];
        const merged = replayWithSteps(remote, commands, false, past);
        assert.deepEqual(merged.steps, saved ? [4] : [2, 4]);
        assert.deepEqual(merged.draft.project, local.project);
        assert.ok(past.every((d) => d.project.rootTasks[1].owner === "p2"));
        assert.deepEqual(past[0].project, remote.data.projects[0]);
        remote.data.projects[0].rootTasks[1].owner = "p0";
        assert.throws(() => replay(remote, commands), /第 2 步.*人选/);
      }
      // The first assignment, if acknowledged, really is part of the base.
      const accepted = structuredClone(base);
      accepted.data.projects[0] = replay(base, actions.slice(0, 2), true).project;
      const tail = replayWithSteps(accepted, rebaseActions(base, local, 1));
      assert.deepEqual(tail.steps, [3, 4]);
      assert.deepEqual(tail.draft.project, local.project);
    }
});

test("合批前后分别改量，逐项核对另一端已保存的最终工作量", () => {
  const { base } = fixture();
  const edit = (id, days) => ({ kind: "effort", id, days });
  const assign = { kind: "assign", ids: ["a", "b"], owner: "p2" };
  const local = replay(
    base,
    [edit("a", 2), edit("b", 2), assign, edit("b", 4), edit("a", 3)],
    true,
  );
  const commands = rebaseActions(base, local);
  const remote = structuredClone(base);
  const [a, b] = remote.data.projects[0].rootTasks;
  a.days = 3;
  b.days = 4;
  const merged = replayWithSteps(remote, commands);
  assert.deepEqual(merged.steps, [3]);
  assert.deepEqual(merged.draft.project, local.project);
  b.profile = [0.5];
  assert.throws(() => replay(remote, commands), /第 2 步.*工作量/);
});

test("已排项改派时用过中间估算，即使后来估算相同也不跳过余量核对", () => {
  const { base } = fixture();
  base.data.calendar = {};
  Object.assign(base.data.projects[0].rootTasks[1], {
    owner: "p0",
    start: "2027-01-04",
  });
  const assign = { kind: "assign", ids: ["b"], owner: "p2", refit: true };
  const local = replay(
    base,
    [assign, { kind: "effort", id: "b", days: 3 }],
    true,
  );
  const remote = structuredClone(base);
  remote.data.projects[0] = structuredClone(local.project);
  assert.throws(
    () => replay(remote, rebaseActions(base, local)),
    /第 1 步.*逐日投入/,
  );
});

test("改量后按区间设固定投入，不能把另一端相同的中间估算当成本人回执", () => {
  const { base } = fixture();
  base.data.calendar = {};
  const assign = { kind: "assign", ids: ["b"], owner: "p2" };
  const effort = { kind: "effort", id: "b", days: 2 };
  const fixed = {
    kind: "fix",
    id: "b",
    owner: "p2",
    from: "2027-01-04",
    to: "2027-01-06",
    rate: 1,
  };
  const remote = structuredClone(base);
  Object.assign(remote.data.projects[0].rootTasks[1], { owner: "p2", days: 2 });
  for (const to of [fixed.to, "2027-01-05"]) {
    const local = replay(base, [assign, effort, { ...fixed, to }], true);
    for (const skip of [0, 1, 2]) {
      const commands = rebaseActions(base, local, skip);
      if (skip < 2 && to === fixed.to)
        assert.throws(() => replay(remote, commands), /第 3 步.*中间/);
      else assert.deepEqual(replay(remote, commands).project, local.project);
    }
  }
});

test("已分组的同人项按最终裁剪后的曲线核对，首步有无回执均一致", () => {
  for (const [middle, end] of [
    [2, 0.5],
    [0.5, 2],
  ]) {
    const { base } = fixture();
    Object.assign(base.data.projects[0].rootTasks[0], {
      owner: "p2",
      days: 3,
      profile: [0.5, 0.75],
    });
    const edit = { kind: "effort", id: "a", days: middle };
    const assign = { kind: "assign", ids: ["a", "b"], owner: "p2" };
    const local = replay(base, [edit, assign, { ...edit, days: end }], true);
    const remote = structuredClone(base);
    remote.data.projects[0] = structuredClone(local.project);
    assert.deepEqual(remote.data.projects[0].rootTasks[0].profile, [0.5]);
    for (const skip of [0, 1]) {
      const commands = rebaseActions(base, local, skip);
      assert.deepEqual(replayWithSteps(remote, commands).steps, []);
      const changed = structuredClone(remote);
      changed.data.projects[0].rootTasks[0].profile = [0.25];
      assert.throws(() => replay(changed, commands), /未完成/);
    }
  }
});

test("混选中新增的已排人力仍核对共享余量，不能拿最终估算替换中间值", () => {
  const { base } = fixture();
  base.data.calendar = {};
  const [a, b] = base.data.projects[0].rootTasks;
  Object.assign(a, { owner: "p2", start: "2027-01-04" });
  Object.assign(b, { owner: "p0", start: "2027-01-06" });
  const edit = { kind: "effort", id: "a", days: 2 };
  const assign = { kind: "assign", ids: ["a", "b"], owner: "p2", refit: true };
  const local = replay(base, [edit, assign, { ...edit, days: 3 }], true);
  const remote = structuredClone(base);
  remote.data.projects[0].rootTasks[0].days = 3;
  assert.throws(
    () => replay(remote, rebaseActions(base, local)),
    /第 1 步.*工作量/,
  );
});

test("中间落位须保留共享余量与前置约束，不能让后项无意顺延", () => {
  const edit = { kind: "effort", id: "a", days: 2 };
  const place = { kind: "move", ids: ["b"], start: "2027-01-04" };
  for (const constraint of ["owner", "before", "after", "local"]) {
    const { base } = fixture();
    base.data.calendar = {};
    const [a, b] = base.data.projects[0].rootTasks;
    Object.assign(a, { start: place.start, owner: "p2" });
    b.owner = constraint === "owner" ? a.owner : "p0";
    const edge = [{ id: "a", lag: 0 }];
    if (constraint === "before") b.predecessors = edge;
    const link = { kind: "link", id: "a", target: "b" };
    const middle = constraint === "local" ? [link, place] : [place];
    const draft = replay(base, [edit, ...middle, { ...edit, days: 3 }], true);
    assert.equal(
      draft.project.rootTasks[1].start,
      constraint === "after" ? place.start : "2027-01-06",
    );
    const latest = structuredClone(base);
    const [remoteA, remoteB] = latest.data.projects[0].rootTasks;
    remoteA.days = 3;
    if (constraint === "before") delete remoteB.predecessors;
    if (constraint === "after") remoteB.predecessors = edge;
    assert.throws(
      () => replay(latest, rebaseActions(base, draft)),
      /第 1 步.*工作量/,
    );
    assert.equal(remoteB.start, "");
  }
});

test("重算按完整依赖链核对中途落位，与草稿中连线的先后顺序无关", () => {
  const edit = { kind: "effort", id: "a", days: 2 };
  const link = (id, target) => ({ kind: "link", id, target });
  for (const order of [
    ["ab", "bc", "cd"],
    ["cd", "bc", "ab"],
    ["bc", "ab", "cd"],
  ]) {
    const { base } = fixture();
    base.data.calendar = {};
    const p = base.data.projects[0];
    const [a, b] = p.rootTasks;
    Object.assign(a, { start: "2027-01-04", owner: "p2" });
    Object.assign(b, { start: "2027-01-06", owner: "p1" });
    p.rootTasks.push(
      { ...b, id: "c", name: "c", start: "2027-01-07" },
      { ...b, id: "d", name: "d", start: "", owner: "p0" },
    );
    p.studio.order.push("c", "d");
    const links = order.map(([x, y]) => link(x, y));
    const move = { kind: "move", ids: ["d"], start: a.start };
    const latest = structuredClone(base);
    latest.data.projects[0].rootTasks[0].days = 3;
    for (const path of [links, links.filter((l) => l.id !== "b")]) {
      const local = replay(
        base,
        [edit, ...path, move, { ...edit, days: 3 }],
        true,
      );
      const rebase = () => replay(latest, rebaseActions(base, local));
      if (path === links) assert.throws(rebase, /第 1 步.*工作量/);
      else assert.deepEqual(rebase().project, local.project);
    }
  }
});

test("中途落位只核对当时仍有效的依赖，先解除和事后解除分别处理", () => {
  const edit = { kind: "effort", id: "a", days: 2 };
  const unlink = { kind: "unlink", id: "a", target: "b" };
  const move = { kind: "move", ids: ["b"], start: "2027-01-04" };
  for (const path of [
    [unlink, edit, move],
    [edit, unlink, move],
    [edit, move, unlink],
  ]) {
    const { base } = fixture();
    base.data.calendar = {};
    const [a, b] = base.data.projects[0].rootTasks;
    Object.assign(a, { start: move.start, owner: "p2" });
    Object.assign(b, { owner: "p0", predecessors: [{ id: "a", lag: 0 }] });
    const local = replay(base, [...path, { ...edit, days: 3 }], true);
    const latest = structuredClone(base);
    latest.data.projects[0].rootTasks[0].days = 3;
    const rebase = () => replay(latest, rebaseActions(base, local));
    if (path.at(-1) === unlink) {
      assert.equal(local.project.rootTasks[1].start, "2027-01-06");
      assert.throws(rebase, /第 1 步.*工作量/);
    } else {
      assert.equal(local.project.rootTasks[1].start, move.start);
      assert.deepEqual(rebase().project, local.project);
    }
  }
});

test("中间落位按改量时的人选检查，已核实提交的连线也属于原排期", () => {
  const { base } = fixture();
  base.data.calendar = {};
  const [a, b] = base.data.projects[0].rootTasks;
  Object.assign(a, { start: "2027-01-04", owner: "p0" });
  b.owner = "p0";
  const edit = { kind: "effort", id: "a", days: 2 };
  const move = { kind: "move", ids: ["b"], start: a.start };
  const edits = [edit, move, { ...edit, days: 3 }];
  const assign = { kind: "assign", ids: ["a"], owner: "p2" };
  const mine = replay(base, [assign, ...edits], true);
  const latest = structuredClone(base);
  latest.data.projects[0].rootTasks[0].days = 3;
  const merged = replay(latest, rebaseActions(base, mine));
  assert.deepEqual(merged.project, mine.project);
  assert.deepEqual(
    merged.actions.map((c) => c.kind),
    ["assign", "move"],
  );
  const linked = replay(
    base,
    [assign, { kind: "link", id: "a", target: "b" }, ...edits],
    true,
  );
  latest.data.projects[0].rootTasks[0].owner = "p2";
  assert.equal(linked.project.rootTasks[1].start, "2027-01-06");
  assert.throws(
    () => replay(latest, rebaseActions(base, linked, 2)),
    /第 3 步.*工作量/,
  );
});

test("两次估算间改派已排项，只有新承接的日期需要核对工作量占用", () => {
  const edit = { kind: "effort", id: "a", days: 2 };
  const assign = { kind: "assign", ids: ["b", "c"], owner: "p2", refit: true };
  for (const owner of ["p0", "p2"]) {
    const { base } = fixture();
    base.data.calendar = {};
    const [a, b] = base.data.projects[0].rootTasks;
    Object.assign(a, { start: "2027-01-04", owner: "p2" });
    Object.assign(b, { start: "2027-01-06", owner });
    const project = base.data.projects[0];
    project.rootTasks.push({
      ...b,
      id: "c",
      name: "c",
      start: "2027-01-07",
      owner: "p2",
    });
    project.studio.order.push("c");
    const local = replay(base, [edit, assign, { ...edit, days: 3 }], true);
    const latest = structuredClone(base);
    latest.data.projects[0].rootTasks[0].days = 3;
    const commands = rebaseActions(base, local);
    if (owner === "p0") {
      assert.throws(() => replay(latest, commands), /第 1 步.*工作量/);
    } else {
      const merged = replay(latest, commands);
      assert.deepEqual(merged.project.studio.batches, [["b", "c"]]);
      assert.equal(merged.project.rootTasks[1].start, b.start);
      assert.equal(merged.project.rootTasks[0].days, 3);
    }
  }
});

test("中途落位依赖当时的工作量，不能只看最后的估算跳过中间步骤", () => {
  const { base } = fixture();
  base.data.projects[0].rootTasks[0].owner = "p2";
  const edit = { kind: "effort", id: "a", days: 2 };
  const local = replay(
    base,
    [
      edit,
      { kind: "move", ids: ["a"], start: "2027-01-29" },
      { ...edit, days: 3 },
    ],
    true,
  );
  const latest = structuredClone(base);
  latest.data.projects[0].rootTasks[0].days = 3;
  assert.throws(
    () => replay(latest, rebaseActions(base, local)),
    /第 1 步.*工作量/,
  );
});

test("先平移再改工作量不能裁掉另一端新设置的逐日投入", () => {
  const { base } = fixture();
  Object.assign(base.data.projects[0].rootTasks[0], {
    days: 2,
    owner: "p0",
    start: "2027-01-04",
  });
  const draft = replay(
    base,
    [
      { kind: "move", ids: ["a"], start: "2027-01-05" },
      { kind: "effort", id: "a", days: 0.5 },
    ],
    true,
  );
  const remote = structuredClone(base);
  remote.data.projects[0].rootTasks[0].profile = [null, 0.25];
  assert.throws(() => replay(remote, rebaseActions(base, draft)), /第 2 步/);
});

test("改量保留净变化，抵消的余量重排不会因外部占用重新生效", () => {
  const { base } = fixture();
  const p = base.data.projects[0];
  Object.assign(p.rootTasks[0], { owner: "p0", start: "2027-01-04" });
  const move = { kind: "move", ids: ["a"], refit: true, start: "2027-01-08" };
  const change = { kind: "effort", id: "a", days: 1.5 };
  const draft = replay(
    base,
    [move, { ...move, start: "2027-01-04" }, change],
    true,
  );
  const remote = structuredClone(base);
  remote.data.people[0].rate = 0.5;
  const result = replay(remote, rebaseActions(base, draft));
  assert.deepEqual(
    result.actions.map((c) => c.kind),
    ["effort"],
  );
  assert.equal(result.project.rootTasks[0].profile, undefined);
  assert.equal(result.project.rootTasks[0].days, 1.5);
});

test("分人结果沿用原存储顺序、空字段、完整组和所选固定区间", () => {
  const { base } = fixture();
  const p = base.data.projects[0];
  const [a, b] = p.rootTasks;
  Object.assign(a, {
    start: "2027-01-04",
    owner: "p2",
    days: 2.5,
    rate: 0.5,
    profile: [0.2, null],
    delivery: { repair: 0.5, testDays: 2, unit: "work", strategy: "after" },
  });
  Object.assign(b, { owner: "p2", start: "2027-01-05" });
  p.rootTasks.push({ ...b, id: "c" }, { ...b, id: "d" });
  p.studio = {
    order: [..."acbd"],
    batches: [["a", "c"]],
    fixed: ["b", "d"].map((id) => ({
      id,
      from: "2027-01-05",
      to: "2027-01-05",
      rate: 1,
    })),
  };
  const command = { kind: "assign", ids: ["b", "a"], owner: "p2" };
  const original = structuredClone(p);
  const encoded = recordResult(command, p).result;
  assert.equal(
    encoded,
    '[[["b","p2","2027-01-05",1,1,null,null,null],["a","p2","2027-01-04",2.5,0.5,[0.2,null],{"repair":0.5,"testDays":2,"unit":"work","strategy":"after"},null]],[["a","c"]],[{"id":"b","from":"2027-01-05","to":"2027-01-05","rate":1}]]',
  );
  assert.deepEqual(p, original);
  assert.equal(command.result, undefined);
});

test("双阶段分人按内容核对，旧计划的交付字段换序不影响改量、调序和回执", () => {
  const { base, before } = fixture();
  const p = base.data.projects[0];
  p.rootTasks.push(...["c", "d"].map((id) => ({ ...p.rootTasks[0], id })));
  p.studio.order.push("c", "d");
  const delivery = {
    repair: 0.2,
    testDays: 2,
    unit: "work",
    strategy: "custom",
    profile: [0.12, 0.08],
  };
  p.rootTasks[0].delivery = Object.fromEntries(
    Object.entries(delivery).reverse(),
  );
  const assign = (owner) => ({ kind: "assign", ids: ["a", "b"], owner });
  const edit = { kind: "effort", id: "a", days: 2 };
  const rank = { kind: "priority", id: "c", target: "d" };
  for (const steps of [
    [assign("p2")],
    [assign("p0"), assign("p2")],
    [edit, assign("p2")],
    [assign("p2"), edit],
    [assign("p0"), assign("p2"), edit],
  ]) {
    const local = replay(base, [...steps, rank], true);
    const commands = rebaseActions(base, local);
    const encoded = JSON.stringify(commands);
    const saved = replay(base, steps, true);
    const remote = structuredClone(base);
    const project = structuredClone(saved.project);
    project.rootTasks[0].delivery = structuredClone(delivery);
    remote.data.projects[0] = project;
    const past = [];
    const merged = replayWithSteps(remote, commands, false, past);
    assert.deepEqual(merged.steps, [steps.length + 1]);
    assert.deepEqual(merged.draft.project, local.project);
    assert.deepEqual(
      past.map((draft) => draft.project),
      [project],
    );
    const attempts = [{ writeId: "test-only", actions: saved.actions }];
    const receipt = (data) =>
      restoredSubmission(
        base,
        before,
        {
          ...before,
          revision: 3,
          data,
          confirmedWrite: "test-only",
          history: [{ action: "沉浸排期 · " + p.name }],
        },
        attempts,
      );
    assert.deepEqual(receipt(remote.data), attempts[0]);
    for (const change of [
      { profile: [0.08, 0.12] },
      { testDays: 3 },
      { unit: "calendar" },
      { actual: "2027-01-06" },
    ]) {
      const conflict = structuredClone(remote);
      Object.assign(conflict.data.projects[0].rootTasks[0].delivery, change);
      assert.throws(() => replay(conflict, commands), /未完成/);
      assert.equal(receipt(conflict.data), undefined);
    }
    assert.equal(JSON.stringify(commands), encoded);
  }
});

test("重算核对最终估算时，不得丢掉分人记录中未识别的字段", () => {
  const { base } = fixture();
  const actions = [
    { kind: "assign", ids: ["b"], owner: "p2" },
    { kind: "effort", id: "b", days: 3 },
  ];
  const local = replay(base, actions, true);
  const remote = structuredClone(base);
  remote.data.projects[0] = structuredClone(local.project);
  const commands = rebaseActions(base, local);
  const rows = JSON.parse(commands[0].result);
  rows[0][0].push("future");
  commands[0].result = JSON.stringify(rows);
  const before = structuredClone(commands);
  assert.throws(() => replay(remote, commands), /第 1 步.*分人/);
  assert.throws(() => replay(base, commands), /第 1 步.*分人/);
  assert.deepEqual(commands, before);
});

test("恢复改派方式和待核对回执，旧分人步骤仍沿用原曲线", (t) => {
  mockStorage(t);
  const { base, before, latest } = fixture();
  const key = studioKey("viewer", before.id, base.pid);
  const a = base.data.projects[0].rootTasks[0];
  Object.assign(a, { start: "2027-01-04", owner: "p1" });
  base.data.people[0].rate = 0.5;
  const change = { kind: "assign", ids: ["a"], owner: "p0" };
  const draft = replay(base, [{ ...change, refit: true }], true);
  assert.deepEqual(draft.project.rootTasks[0].profile, [0.5]);
  const attempt = { writeId: "test-only", actions: draft.actions };
  assert.ok(remember(key, base, draft.actions, [attempt]));
  const restored = readDraft(key, base);
  assert.deepEqual(restored.project, draft.project);
  assert.equal(restored.actions[0].refit, true);
  assert.equal(restored.past.length, 1);
  assert.deepEqual(restored.past[0].project, base.data.projects[0]);
  latest.data = replace(base.data, draft.project);
  assert.deepEqual(
    restoredSubmission(base, before, latest, restored.attempts),
    attempt,
  );
  // No new field in legacy actions. They must never opt into refitting.
  const old = replay(base, [{ ...change, owner: "p2" }], true);
  assert.ok(remember(key, base, old.actions));
  const legacy = readDraft(key, base);
  assert.deepEqual(legacy.project.rootTasks[0], { ...a, owner: "p2" });
  const next = structuredClone(base);
  next.data.people[2].rate = 0.5;
  assert.throws(() => replay(next, rebaseActions(base, legacy)), /人力冲突/);
});

test("旧单项分人再移出可恢复后续调序，旧回执仍须逐项匹配存档", (t) => {
  mockStorage(t);
  const { base, before, latest } = fixture();
  const key = studioKey("viewer", before.id, base.pid);
  const assigned = replay(
    base,
    [{ kind: "assign", ids: ["a"], owner: "p0" }],
    true,
  );
  const [current] = assigned.actions;
  const result = JSON.parse(current.result);
  result[1] = [["a"]];
  const old = {
    ...JSON.parse(JSON.stringify(current)),
    result: JSON.stringify(result),
  };
  const attempt = { writeId: latest.confirmedWrite, actions: [old] };
  const detach = {
    kind: "split",
    id: "a",
    mode: "detach",
    intent: { after: false, source: ["a"], destination: [] },
  };
  const rank = { kind: "priority", id: "a", target: "b" };
  assert.ok(remember(key, base, [old, detach, rank], [attempt]));
  const draft = readDraft(key, base);
  assert.deepEqual(draft.project.studio.order, ["b", "a"]);
  assert.deepEqual(draft.project.studio.batches, []);
  assert.deepEqual(draft.project.rootTasks[0].owner, "p0");
  assert.deepEqual(
    draft.actions.map((c) => c.kind),
    ["assign", "priority"],
  );
  assert.deepEqual(draft.past[1].project, assigned.project);
  assert.deepEqual(draft.attempts, [attempt]);
  latest.data = replace(base.data, assigned.project);
  assert.deepEqual(
    restoredSubmission(base, before, latest, draft.attempts)?.actions,
    assigned.actions,
  );
  const older = structuredClone(latest);
  older.data.projects[0].studio.batches = [["a"]];
  assert.equal(
    restoredSubmission(base, before, older, draft.attempts),
    undefined,
  );
});

test("旧单项的调序、合并与移出必须核对源项和目标编号，实际成组后不得套用", () => {
  const { base } = fixture();
  const project = base.data.projects[0];
  for (const task of project.rootTasks) task.owner = "p0";
  project.studio.batches = [["a"], ["b"]];
  const intent = { after: true, source: ["a"], destination: ["b"] };
  for (const kind of ["priority", "merge"]) {
    const action = { kind, id: "a", target: "b", intent };
    const { studio } = replay(base, [action]).project;
    assert.deepEqual(
      studio.order,
      kind === "priority" ? ["b", "a"] : ["a", "b"],
    );
    assert.deepEqual(studio.batches, kind === "merge" ? [["a", "b"]] : []);
    for (const patch of [{ source: ["b"] }, { destination: ["a"] }])
      assert.throws(
        () => replay(base, [{ ...action, intent: { ...intent, ...patch } }]),
        /批次成员已变化/,
      );
  }
  const detach = {
    kind: "split",
    id: "a",
    mode: "detach",
    intent: { after: false, source: ["a"], destination: [] },
  };
  assert.deepEqual(replay(base, [detach]).actions, []);
  assert.throws(() => replay(base, [{ ...detach, id: "b" }]), /批次成员已变化/);
  for (const edit of [
    (p) => (p.studio.batches = [["a", "b"]]),
    (p) => (p.rootTasks[0].owner = ""),
    (p) => p.rootTasks.shift(),
    (p) => {
      const from = "2027-01-04";
      p.rootTasks[0].start = from;
      p.studio.fixed = [{ id: "a", from, to: from, rate: 1 }];
    },
  ]) {
    const changed = structuredClone(base);
    edit(changed.data.projects[0]);
    assert.throws(() => replay(changed, [detach]), /第 1 步未完成/);
  }
});

test("同版暂存待排起点，区分手填、清空和未编辑，损坏的提示不影响回执", (t) => {
  const map = mockStorage(t);
  const { base, attempts } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const owner = base.data.people[0].id;
  base.data.projects[0].rootTasks[1].owner = owner;
  const { actions } = replay(
    base,
    [{ kind: "assign", ids: ["a"], owner }],
    true,
  );
  const starts = new Map([
    ["a", ""],
    ["b", "2027-02-16"],
  ]);
  const navigation = { month: "2027-01" };
  assert.ok(remember(key, base, actions, attempts, 0, { navigation, starts }));
  const restored = readDraft(key, base);
  assert.deepEqual(restored.starts, starts);
  assert.deepEqual(restored.actions, actions);
  assert.deepEqual(restored.project.studio.batches, []);
  assert.ok(
    restored.project.rootTasks.every(
      (task) => !task.start && task.owner === owner,
    ),
  );
  assert.deepEqual(restored.past[0].project, base.data.projects[0]);
  assert.equal(
    readDraft(key, { ...base, day: "2026-12-31" }).starts,
    undefined,
  );
  assert.equal(readDraft(key, { ...base, revision: 3 }).starts, undefined);
  const raw = JSON.parse(map.get(key));
  for (const invalid of [
    "bad",
    [null],
    [["a", "2027-02-29"]],
    [["a", 0]],
    [["missing", "2027-01-05"]],
  ]) {
    raw.hints.starts = invalid;
    map.set(key, JSON.stringify(raw));
    const recovered = readDraft(key, base);
    assert.equal(recovered.starts, undefined);
    assert.deepEqual(recovered.actions, actions);
    assert.deepEqual(recovered.attempts, attempts);
  }
  assert.ok(remember(key, base, actions, attempts, 0, { navigation }));
  assert.equal(readDraft(key, base).starts, undefined);
});

test("旧草稿的越界起点按已清空恢复，撤销时也不能回退到默认日期", (t) => {
  mockStorage(t);
  const { base, attempts } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const navigation = { month: "2027-01" };
  const owner = base.data.people[0].id;
  for (const task of base.data.projects[0].rootTasks) task.owner = owner;
  const past = [];
  const { actions } = replay(
    base,
    [{ kind: "release", ids: ["a"] }],
    true,
    past,
  );
  for (const value of [
    "1999-12-31",
    "2100-01-01",
    "10000-01-01",
    "2000-01-01",
    "2099-12-31",
  ]) {
    const expected = value.startsWith("20") ? value : "";
    past[0].starts = new Map([["a", value]]);
    const starts = new Map([["b", value]]);
    assert.ok(
      remember(key, base, actions, attempts, 0, { navigation, past, starts }),
    );
    const saved = readDraft(key, base);
    assert.deepEqual(saved.starts, new Map([["b", expected]]));
    assert.deepEqual(saved.past[0].starts, new Map([["a", expected]]));
    assert.deepEqual(saved.attempts, attempts);
  }
});

test("仅改手填起点和月份时不重写长操作记录，刷新、分叉及放弃按本次草稿恢复", (t) => {
  const map = mockStorage(t);
  const { base, attempts } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const { actions } = attempts[0];
  for (const task of base.data.projects[0].rootTasks)
    task.owner = base.data.people[0].id;
  const hints = (month, start) => ({
    navigation: { month },
    starts: new Map([["a", start]]),
  });
  const log = {};
  assert.ok(
    remember(key, base, actions, attempts, 0, hints("2027-01", ""), log),
  );
  const main = map.get(key);
  assert.ok(
    remember(
      key,
      base,
      actions,
      attempts,
      0,
      hints("2027-02", "2027-02-16"),
      log,
      true,
    ),
  );
  assert.equal(map.get(key), main);
  const restoredLog = {};
  const restored = readDraft(key, base, restoredLog);
  assert.equal(restored.navigation.month, "2027-02");
  assert.equal(restored.starts.get("a"), "2027-02-16");
  assert.deepEqual(restored.attempts, attempts);
  assert.ok(
    remember(
      key,
      base,
      restored.actions,
      restored.attempts,
      restored.stepOffset,
      hints("2027-03", ""),
      restoredLog,
      true,
    ),
  );
  assert.equal(map.get(key), main);
  assert.equal(readDraft(key, base).starts.get("a"), "");
  const extra = [...map.entries()].find(([name]) => name !== key);
  assert.ok(extra);
  map.delete(key);
  assert.equal(readDraft(key, base).starts, undefined);
  assert.ok(
    remember(
      key,
      base,
      restored.actions,
      restored.attempts,
      restored.stepOffset,
      hints("2027-03", "2027-03-12"),
      restoredLog,
      true,
    ),
  );
  assert.equal(readDraft(key, base).starts.get("a"), "2027-03-12");
  assert.deepEqual(readDraft(key, base).attempts, attempts);
  const next = [...attempts, { ...attempts[0], writeId: "another" }];
  assert.ok(
    remember(key, base, actions, next, 0, hints("2027-04", "2027-04-02"), log),
  );
  assert.equal(map.size, 1);
  for (const old of [extra[1], "invalid"]) {
    map.set(extra[0], old);
    const recovered = readDraft(key, base);
    assert.equal(recovered.navigation.month, "2027-04");
    assert.equal(recovered.starts.get("a"), "2027-04-02");
    assert.deepEqual(recovered.attempts, next);
  }
  // A tab restored from an older snapshot may have the same revision but
  // a different set of pending writes. Rebuild the current branch in full.
  map.set(key, main);
  assert.ok(
    remember(key, base, actions, next, 0, hints("2027-05", ""), log, true),
  );
  const active = readDraft(key, base);
  assert.equal(active.starts.get("a"), "");
  assert.equal(active.navigation.month, "2027-05");
  assert.deepEqual(active.attempts, next);
  forgetDraft(key);
  assert.equal(map.size, 0);
});

function longUndo(t) {
  const map = mockStorage(t);
  const { base } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const commands = Array.from({ length: 36 }, () => ({
    kind: "priority",
    id: "a",
    target: "b",
  }));
  const { actions } = replay(base, commands, true);
  actions[0] = { ...actions[0], marker: "x".repeat(300000) };
  const attempts = [];
  const log = {};
  const write = (list, mode = false, sent = attempts) =>
    remember(
      key,
      base,
      list,
      sent,
      3,
      {
        navigation: { month: "2027-02" },
        past: [{ actions: actions.slice(0, 6), stepOffset: 3 }],
      },
      log,
      mode,
    );
  assert.ok(write(actions));
  assert.ok(write(actions.slice(0, 35), true));
  return { map, base, key, actions, write };
}

test("长草稿连续撤销重做只更新当前位置，重开只恢复当前步骤和允许撤销的范围", (t) => {
  const { map, base, key, actions, write } = longUndo(t);
  const main = map.get(key);
  const sizes = [];
  sessionStorage.setItem = (k, v) => {
    sizes.push(v.length);
    map.set(k, v);
  };
  for (const count of [34, 33, 34, 35, 36, 35]) {
    const active = actions.slice(0, count);
    assert.ok(write(active, true));
    assert.ok(write(active, true));
    const saved = readDraft(key, base);
    assert.equal(saved.actions.length, count);
    assert.equal(saved.stepOffset, 3);
    assert.equal(saved.past.length, count - 6);
    assert.equal(saved.project.studio.order[0], count % 2 ? "b" : "a");
  }
  assert.ok(Math.max(...sizes) < 2000);
  assert.equal(map.get(key), main);
  assert.ok(write(actions.slice(0, 35)));
  assert.equal(map.size, 1);
  assert.equal(JSON.parse(map.get(key)).actions.length, 35);
});

test("长草稿断开的位置记录不能恢复已撤销尾部，分叉及回执保留各自完整提交", (t) => {
  const { map, base, key, actions, write } = longUndo(t);
  const pointer = key + ":hints";
  const original = map.get(pointer);
  assert.ok(original);
  const stored = JSON.parse(original);
  for (const bad of [
    undefined,
    "{",
    JSON.stringify({ ...stored, token: "old" }),
    JSON.stringify({ ...stored, count: 5, undoFrom: 0 }),
    ...[-1, 2.5, 36, "6", null].map((undoFrom) =>
      JSON.stringify({ ...stored, undoFrom }),
    ),
    ...[-1, 0, 1.2, 37, "35", null].map((count) =>
      JSON.stringify({ ...stored, count }),
    ),
  ]) {
    map.set(pointer, bad);
    assert.equal(readDraft(key, base).actions.length, 0);
  }
  map.set(pointer, original);
  const fork = [
    ...actions.slice(0, 35),
    { kind: "assign", ids: ["a"], owner: base.data.people[0].id },
  ];
  assert.ok(write(fork, true));
  map.set(pointer, original);
  assert.equal(readDraft(key, base).actions.at(-1).kind, "assign");
  const pending = [{ writeId: "saved", actions: fork }];
  assert.ok(write(fork.slice(0, 35), true, pending));
  const restored = readDraft(key, base);
  assert.equal(restored.actions.length, 35);
  assert.deepEqual(restored.attempts, pending);
  assert.ok(write([], true));
  assert.equal(map.size, 0);
});

test("长草稿刷新后再撤销并提交，回执只核对当前分支", (t) => {
  const { map, base, key } = longUndo(t);
  const log = {};
  const active = readDraft(key, base, log);
  const { actions } = active.past.at(-1);
  const hints = {
    navigation: active.navigation,
    past: active.past.slice(0, -1),
  };
  const save = (attempts) =>
    remember(key, base, actions, attempts, active.stepOffset, hints, log, true);
  assert.ok(save(active.attempts));
  const pointer = map.get(key + ":hints");
  assert.equal(readDraft(key, base).actions.length, 34);
  assert.ok(
    save([{ writeId: "current", actions, stepOffset: active.stepOffset }]),
  );
  assert.equal(map.size, 1);
  map.set(key + ":hints", pointer);
  const after = readDraft(key, base);
  assert.equal(after.actions.length, 34);
  assert.equal(after.past.length, 28);
  assert.deepEqual(after.attempts, [
    { writeId: "current", actions, stepOffset: 3 },
  ]);
});

test("长草稿写入撤销位置遇配额不足时改为整写，失败不留下旧步骤", (t) => {
  const { map, base, key, actions, write } = longUndo(t);
  sessionStorage.setItem = (k, v) => {
    if (k !== key) throw Error("quota");
    map.set(k, v);
  };
  assert.ok(write(actions.slice(0, 34), true));
  assert.equal(map.size, 1);
  assert.equal(readDraft(key, base).actions.length, 34);
  sessionStorage.setItem = () => {
    throw Error("quota");
  };
  assert.equal(write(actions.slice(0, 33), true), false);
  assert.equal(map.size, 0);
});

test("日期单独暂存遇配额不足时尝试合写，仍失败则清除旧记录", (t) => {
  const map = mockStorage(t);
  const { base, attempts } = fixture();
  const { actions } = attempts[0];
  const key = studioKey("viewer", "group", base.pid);
  const log = {};
  const write = (month) =>
    remember(
      key,
      base,
      actions,
      attempts,
      0,
      { navigation: { month } },
      log,
      true,
    );
  assert.ok(write("2027-01"));
  assert.ok(write("2027-02"));
  let blockAll = false;
  sessionStorage.setItem = (k, value) => {
    if (blockAll || k !== key) throw Error("quota");
    map.set(k, value);
  };
  assert.ok(write("2027-03"));
  assert.equal(map.size, 1);
  assert.equal(readDraft(key, base).navigation.month, "2027-03");
  blockAll = true;
  assert.equal(write("2027-04"), false);
  assert.equal(map.size, 0);
});

test("重开保留落位行和起始月份，日历变更与迟到回执均能推算跨月建议", (t) => {
  const map = mockStorage(t);
  const { base } = fixture();
  const p = base.data.projects[0];
  for (const task of p.rootTasks) task.owner = base.data.people[0].id;
  p.studio.batches = [["a", "b"]];
  base.data.calendar = {};
  const { actions, project } = replay(
    base,
    [{ kind: "move", ids: ["a", "b"], start: "2027-01-28" }],
    true,
  );
  const navigation = { month: "2027-01" };
  const placement = { navigation, month: navigation.month, step: 4, id: "b" };
  const key = studioKey("viewer", "group", p.id);
  assert.ok(remember(key, base, actions, [], 3, { navigation, placement }));
  const saved = readDraft(key, base);
  assert.equal(saved.placement.step, placement.step);
  assert.equal(saved.placement.id, placement.id);
  assert.equal(saved.placement.month, placement.month);
  assert.equal(saved.placement.navigation, saved.navigation);
  assert.equal(saved.past[0].placement, undefined);
  const calendar = { "2027-01-29": false };
  const next = { ...base, revision: 3, data: { ...base.data, calendar } };
  const replayed = placementReplay(saved.placement, calendar, {
    project: p,
    offset: 3,
  });
  replayWithSteps(
    next,
    rebaseActions(base, saved),
    false,
    [],
    replayed.observe,
  );
  assert.equal(replayed.current.id, "b");
  const confirmed = placementReplay(saved.placement, calendar, {
    project,
    confirmed: actions,
    offset: 3,
  });
  assert.equal(confirmed.current.step, 0);
  assert.equal(confirmed.current.span.start, "2027-02-01");
  const raw = JSON.parse(map.get(key));
  for (const patch of [
    { step: 3 },
    { step: { toString: null } },
    { step: 0, id: "other" },
    { id: "other" },
    { month: "2027-14" },
  ]) {
    Object.assign(raw.hints.moves[0], placement, patch);
    map.set(key, JSON.stringify(raw));
    const recovered = readDraft(key, base);
    assert.deepEqual(recovered.actions, actions);
    assert.equal(recovered.placement, undefined);
  }
  assert.ok(
    remember(key, base, actions, [], 3, {
      navigation: { month: "2027-03" },
      placement,
    }),
  );
  const manual = readDraft(key, base);
  assert.equal(manual.navigation.month, "2027-03");
  assert.equal(manual.placement, undefined);
});

test("已确认的落位行暂时移出项目，重开后仍可按原编号恢复跨月建议", (t) => {
  const map = mockStorage(t);
  const { base, attempts } = fixture();
  const project = base.data.projects[0];
  const key = studioKey("viewer", "group", base.pid);
  const navigation = { month: "2027-01" };
  const previous = {
    id: "removed",
    navigation,
    month: navigation.month,
    step: 0,
    intermediate: true,
    span: { start: "2027-02-01", end: "2027-02-04" },
  };
  const placement = {
    id: previous.id,
    navigation,
    month: navigation.month,
    step: 0,
    previous,
  };
  const actions = attempts[0].actions;
  assert.ok(remember(key, base, actions, [], 0, { navigation, placement }));
  const restored = readDraft(key, base);
  assert.equal(restored.placement?.previous?.id, previous.id);
  assert.deepEqual(restored.actions, actions);
  assert.equal(
    placementReplay(restored.placement, {}, { project }).current.month,
    "2027-01",
  );
  const items = new Map([
    [
      previous.id,
      {
        project: { id: "other" },
        start: "2027-03-01",
        end: "2027-03-04",
      },
    ],
  ]);
  assert.equal(
    placementReplay(restored.placement, {}, { project, items }).current.month,
    "2027-01",
  );
  const returned = structuredClone(project);
  returned.rootTasks.push({
    ...project.rootTasks[0],
    id: previous.id,
    start: "2027-01-28",
    days: 4,
  });
  returned.studio.order.push(previous.id);
  const expected = placementReplay(
    placement,
    {},
    { project: returned },
  ).current;
  const actual = placementReplay(
    restored.placement,
    {},
    { project: returned },
  ).current;
  assert.equal(expected.month, "2027-02");
  assert.deepEqual(actual, expected);
  const raw = JSON.parse(map.get(key));
  raw.hints.moves[0].priorProject = "other";
  map.set(key, JSON.stringify(raw));
  assert.equal(readDraft(key, base).placement, undefined);
  assert.deepEqual(readDraft(key, base).actions, actions);
});

test("暂存分人月份按同次选择还原，同月分次指派不互相影响", (t) => {
  mockStorage(t);
  const { base } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const { actions } = replay(
    base,
    [{ kind: "assign", ids: ["a", "b"], owner: base.data.people[0].id }],
    true,
  );
  const navigation = { month: "2027-01" };
  const first = { month: "2027-02" };
  for (const second of [first, { ...first }]) {
    const startMonths = new Map([
      ["a", first],
      ["b", second],
    ]);
    assert.ok(remember(key, base, actions, [], 0, { navigation, startMonths }));
    const saved = readDraft(key, base);
    assert.deepEqual(saved.startMonths, startMonths);
    assert.equal(
      saved.startMonths.get("a") === saved.startMonths.get("b"),
      first === second,
    );
  }
});

test("重开后撤销清除或改派还原原分人月份，不暂存历史计划", (t) => {
  const map = mockStorage(t);
  const { base } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const navigation = { month: "2027-01" };
  const initial = { month: "2027-02" };
  const origins = new Map([
    ["a", initial],
    ["b", initial],
  ]);
  for (const kind of ["release", "assign"]) {
    const past = [];
    const { actions } = replay(
      base,
      [
        { kind: "assign", ids: ["a", "b"], owner: base.data.people[0].id },
        { kind: "split", id: "a", mode: "all" },
        { kind, ids: ["a"], owner: base.data.people[1].id },
      ],
      true,
      past,
    );
    past[1].startMonths = past[2].startMonths = origins;
    const startMonths = new Map([["b", initial]]);
    if (kind === "assign") startMonths.set("a", navigation);
    assert.ok(
      remember(key, base, actions, [], 0, { navigation, startMonths, past }),
    );
    assert.doesNotMatch(map.get(key), /rootTasks|features|calendar/);
    const saved = readDraft(key, base);
    assert.deepEqual(saved.startMonths, startMonths);
    for (const snapshot of saved.past.slice(1)) {
      assert.deepEqual(snapshot.startMonths, origins);
      assert.equal(
        snapshot.startMonths.get("a"),
        snapshot.startMonths.get("b"),
      );
    }
    assert.equal(saved.past[0].startMonths.size, 0);
  }
});

test("暂存的撤销历史按步骤找回清除人选前的手填起点与空值", (t) => {
  const map = mockStorage(t);
  const { base } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const navigation = { month: "2027-01" };
  const past = [];
  const { actions } = replay(
    base,
    [
      { kind: "assign", ids: ["a", "b"], owner: base.data.people[0].id },
      { kind: "split", id: "a", mode: "all" },
      { kind: "release", ids: ["a"] },
      { kind: "release", ids: ["b"] },
    ],
    true,
    past,
  );
  past[2].starts = new Map([
    ["a", ""],
    ["b", "2027-02-16"],
  ]);
  past[3].starts = new Map([["b", "2027-02-16"]]);
  assert.ok(remember(key, base, actions, [], 0, { navigation, past }));
  const saved = readDraft(key, base);
  assert.equal(saved.starts, undefined);
  assert.deepEqual(
    saved.past.map((p) => p.starts),
    past.map((p) => p.starts),
  );
  assert.equal(map.get(key).split("2027-02-16").length, 2);
});

test("重算跳过抵消步骤后不跨过遗失起点的清除操作，刷新仍可撤销后续调序", (t) => {
  mockStorage(t);
  const { base } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const navigation = { month: "2027-01" };
  const project = base.data.projects[0];
  project.rootTasks[0].owner = base.data.people[0].id;
  project.studio.batches = [["a"]];
  const rebuilt = [];
  const actions = [
    { kind: "release", ids: ["a"] },
    { kind: "priority", id: "a", target: "b" },
  ];
  const next = replay(base, actions, true, rebuilt);
  // Step 2 is no longer in the 30 most recent snapshots. Step 33 survives.
  const recent = [{ ...rebuilt[1], stepOffset: 31 }];
  const past = assignmentHistory(recent, rebuilt, [2, 33], next.actions);
  assert.deepEqual(
    past.map((s) => s.actions.length),
    [1],
  );
  for (const available of [past, []]) {
    assert.ok(
      remember(key, base, next.actions, [], 0, { navigation, past: available }),
    );
    const saved = readDraft(key, base);
    assert.deepEqual(saved.actions, next.actions);
    assert.equal(saved.past.length, available.length);
    assert.ok(saved.past.every((s) => !s.project.rootTasks[0].owner));
  }
});

test("往返调序后再拆批，重开撤销从被压缩的前缀末尾恢复原起点", (t) => {
  mockStorage(t);
  const { base } = fixture();
  const project = base.data.projects[0];
  project.studio.batches = [["a", "b"]];
  for (const task of project.rootTasks) task.owner = base.data.people[0].id;
  const key = studioKey("viewer", "group", project.id);
  const navigation = { month: "2027-01" };
  const roundTrip = replay(
    base,
    [
      { kind: "priority", id: "a", target: "b" },
      { kind: "priority", id: "a", target: "b" },
    ],
    true,
  );
  assert.deepEqual(roundTrip.project.studio, project.studio);
  const { actions } = replay(
    base,
    [{ kind: "split", id: "a", mode: "all" }],
    true,
  );
  for (const value of ["", "2027-02-16"]) {
    const starts = new Map([["a", value]]);
    const past = [{ ...roundTrip, stepOffset: 4, starts }];
    assert.ok(remember(key, base, actions, [], 6, { navigation, past }));
    const restored = readDraft(key, base);
    assert.equal(restored.past.length, 1);
    assert.deepEqual(restored.past[0].starts, starts);
    assert.equal(restored.past[0].stepOffset, 6);
    assert.equal(restored.starts, undefined);
  }
});

test("重开后沿用已抵消的步骤数，撤销快照和待核对回执分别保留原编号", (t) => {
  const map = mockStorage(t);
  const { base, before, latest, attempts } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const pending = { ...attempts[0], stepOffset: 2 };
  const actions = replay(
    base,
    [
      ...pending.actions,
      { kind: "assign", ids: ["a"], owner: base.data.people[0].id },
    ],
    true,
  ).actions;
  assert.ok(remember(key, base, actions, [pending], 4));
  const restored = readDraft(key, base);
  assert.deepEqual(restored.actions, actions);
  assert.equal(restored.stepOffset, 4);
  assert.deepEqual(
    restored.past.map((p) => p.stepOffset),
    [4, 4],
  );
  assert.deepEqual(
    rebaseActions(base, restored).map((c) => c.draftStep),
    [5, 6],
  );
  assert.equal(rebaseActions(base, restored.past[1])[0].draftStep, 5);
  assert.equal(rebaseActions(base, restored, 1)[0].draftStep, 6);
  assert.deepEqual(
    restoredSubmission(base, before, latest, restored.attempts),
    pending,
  );
  const raw = JSON.parse(map.get(key));
  for (const value of [undefined, "4", -1, 1.2, Number.MAX_SAFE_INTEGER]) {
    raw.stepOffset = value;
    raw.attempts[0].stepOffset = value;
    map.set(key, JSON.stringify(raw));
    const old = readDraft(key, base);
    assert.deepEqual(old.actions, actions);
    assert.deepEqual(
      rebaseActions(base, old).map((c) => c.draftStep),
      [1, 2],
    );
    assert.deepEqual(
      restoredSubmission(base, before, latest, old.attempts),
      attempts[0],
    );
  }
});

test("同一长草稿与待核对请求只存一份共同步骤，分叉重开仍能核对原提交", (t) => {
  const map = mockStorage(t);
  const { base, before, latest, attempts } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const first = attempts[0].actions[0];
  const large = { ...first, marker: "x".repeat(10000) };
  const pending = { ...attempts[0], actions: [large] };
  const extra = { ...first, id: "b", target: "a" };
  const earlier = { ...pending, writeId: "earlier", actions: [large, extra] };
  assert.ok(remember(key, base, [large], [pending, earlier]));
  assert.ok(map.get(key).length < 12000);
  const restored = readDraft(key, base);
  assert.deepEqual(restored.attempts, [pending, earlier]);
  assert.equal(
    restoredSubmission(base, before, latest, restored.attempts)?.writeId,
    pending.writeId,
  );
  const packed = JSON.parse(map.get(key));
  packed.attempts[0].prefix = 2;
  map.set(key, JSON.stringify(packed));
  assert.equal(readDraft(key, base).attempts, undefined);
  map.set(
    key,
    JSON.stringify({
      format: 1,
      revision: base.revision,
      day: base.day,
      actions: [first],
      attempts,
    }),
  );
  assert.deepEqual(readDraft(key, base).attempts, attempts);
});

test("撤销后相同的未确认尾步只暂存一次，回执仍逐笔保留", (t) => {
  const map = mockStorage(t);
  const { base, before, latest, attempts } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const first = attempts[0].actions[0];
  const long = { ...first, marker: "x".repeat(10000) };
  const pending = [
    { ...attempts[0], actions: [long] },
    {
      writeId: "retry",
      actions: [structuredClone(long)],
      stepOffset: 4,
      cascade: [],
    },
  ];
  for (const current of [[], [{ ...first, id: "b", target: "a" }]]) {
    assert.ok(remember(key, base, current, pending));
    assert.ok(map.get(key).length < 12000);
    const result = readDraft(key, base);
    assert.deepEqual(result.attempts, pending);
    for (const receipt of pending) {
      assert.deepEqual(
        restoredSubmission(
          base,
          before,
          { ...latest, confirmedWrite: receipt.writeId },
          result.attempts,
        ),
        receipt,
      );
    }
    const packed = JSON.parse(map.get(key));
    assert.equal(packed.pool.length, 1);
    for (const bad of [1, -1, 0.5, null, "0"]) {
      packed.attempts[1].tail[0] = bad;
      map.set(key, JSON.stringify(packed));
      assert.equal(readDraft(key, base).attempts, undefined);
    }
  }
});

test("刷新后撤销一步，多次重试共享的前后步骤只按内容比较一次", (t) => {
  mockStorage(t);
  const { base } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const { actions } = replay(
    base,
    [
      { kind: "priority", id: "a", target: "b" },
      { kind: "priority", id: "b", target: "a" },
    ],
    true,
  );
  const sent = Array.from({ length: 20 }, (_, i) => ({
    writeId: "retry" + i,
    actions,
  }));
  assert.ok(remember(key, base, actions, sent));
  const { attempts, past } = readDraft(key, base);
  const current = past.at(-1).actions;
  assert.equal(current.length, 1);
  // Replayed actions need a content comparison with the restored prefix.
  // Count reads instead of timing the machine running this test.
  const commands = new Set([...current, ...attempts.flatMap((a) => a.actions)]);
  let reads = 0;
  for (const command of commands) {
    const { kind } = command;
    Object.defineProperty(command, "kind", {
      get() {
        reads++;
        return kind;
      },
    });
  }
  assert.ok(remember(key, base, current, attempts));
  assert.ok(
    reads <= 2 * commands.size,
    "每步至多读取一次用于比较、一次用于写入，实际共 " + reads,
  );
  assert.deepEqual(readDraft(key, base).attempts, sent);
  // Cached comparisons must not leak into the next write.
  current[0].marker = "本次分支";
  assert.ok(remember(key, base, current, attempts));
  assert.deepEqual(readDraft(key, base).attempts, sent);
});

test("撤销到空草稿仍暂存待核对操作，换版本、账号或放弃后不得恢复", (t) => {
  mockStorage(t);
  const { base, attempts } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  assert.equal(remember(key, base, [], attempts), true);
  assert.deepEqual(readDraft(key, base).attempts, attempts);
  assert.equal(readDraft(key, { ...base, revision: 3 }).attempts, undefined);
  assert.equal(
    readDraft(studioKey("other", "group", base.pid), base).attempts,
    undefined,
  );
  forgetDraft(key);
  assert.equal(readDraft(key, base).attempts, undefined);
});

test("暂存上限同时约束当前草稿和每次未确认提交，不能只恢复撤销后的草稿", (t) => {
  const map = mockStorage(t);
  const { base } = fixture();
  const key = studioKey("viewer", "group", base.pid);
  const steps = replay(
    base,
    Array(501).fill({ kind: "priority", id: "a", target: "b" }),
    true,
  ).actions;
  const limit = { writeId: "at-limit", actions: steps.slice(0, 500) };
  const over = { writeId: "over-limit", actions: steps };
  assert.equal(remember(key, base, steps.slice(0, 499), [limit]), true);
  const saved = readDraft(key, base);
  assert.equal(saved.actions.length, 499);
  assert.deepEqual(saved.attempts, [limit]);
  for (const actions of [steps.slice(0, 500), []]) {
    assert.equal(remember(key, base, actions, [limit, over]), false);
    assert.equal(map.has(key), false);
  }
  assert.equal(remember(key, base, steps, [limit]), false);
  assert.equal(remember(key, base, [], [limit]), true);
  assert.deepEqual(readDraft(key, base).attempts, [limit]);

  // Previously the writer accepted this combination but the reader silently
  // dropped the pending request. Keep the warning without replaying 501 steps.
  const old = JSON.parse(map.get(key));
  old.actions = steps.slice(0, 500);
  old.attempts = [over];
  map.set(key, JSON.stringify(old));
  const reopened = readDraft(key, base);
  assert.equal(reopened.actions.length, 500);
  assert.equal(reopened.attempts[0].writeId, over.writeId);
  assert.equal(fitsStorage(reopened.actions, reopened.attempts), false);
  const { before, latest } = fixture();
  assert.equal(
    restoredSubmission(
      base,
      before,
      { ...latest, confirmedWrite: over.writeId },
      reopened.attempts,
    ),
    undefined,
  );
});

test("重开草稿按当时确认的联动选择核对，不把其他人后续日期当作本次保存", () => {
  const { base, before, attempts, latest } = fixture();
  latest.data = structuredClone(latest.data);
  latest.data.projects[0].rootTasks[1].start = "2027-01-06";
  latest.history[0].action = "联动顺延 1 项 · " + latest.history[0].action;
  attempts[0].cascade = [["b", "2027-01-06"]];
  assert.deepEqual(
    restoredSubmission(base, before, latest, attempts),
    attempts[0],
  );
  latest.data.projects[0].rootTasks[1].start = "2027-01-07";
  assert.equal(restoredSubmission(base, before, latest, attempts), undefined);
});
