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
import { rebaseActions, replay, replace } from "../src/ui/studio/draft.ts";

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
