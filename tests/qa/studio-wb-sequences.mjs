import { receiptAction } from "../../src/ui/studio/receipt.ts";
import { studioLabels } from "../../src/domain/studioOrder.ts";
import { indexTree } from "../../src/domain/tree.ts";
import assert from "node:assert/strict";
import { reconcileStudio } from "../../src/domain/studioReconcile.ts";
import { validate } from "../../src/server/validate.ts";
import { schedule } from "../../src/domain/plan.ts";
import { sample } from "../../src/domain/sample.ts";
import { createPreviewSession } from "../../src/ui/studio/previewSession.ts";
import {
  captureIntent,
  projectSignature,
  recordResult,
  run,
  replay,
  rebaseActions,
  replayWithSteps,
} from "../../src/ui/studio/draft.ts";
const named = process.env.STUDIO_SEQUENCE_LABELS === "1";
const special = [
  "前",
  "前、中",
  "后",
  "中、后",
  "接口 → 「交付」",
  "接口 · 开发准出",
];
let captions = 0;
const kinds = new Set();
function freezePlan(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
  for (const item of Object.values(value)) freezePlan(item);
  Object.freeze(value);
}
// Keep the weekday of each fixture day, including the two fixed intervals.
const anchor = process.env.STUDIO_SEQUENCE_FRIDAY || "2027-01-01";
const startUTC = Date.parse(anchor + "T00:00:00Z");
assert.equal(new Date(startUTC).getUTCDay(), 5);
const dates = Array.from({ length: 31 }, (_, i) =>
  new Date(startUTC + i * 86400000).toISOString().slice(0, 10),
);
const day = (n) => dates[n - 1];
const mixed = process.env.STUDIO_MIXED === "1";
const estimates = process.env.STUDIO_ESTIMATES === "1";
const stepsPerTrial = Number(process.env.STUDIO_STEPS || 44);
const trials = Number(process.env.STUDIO_TRIALS || 40);
const receipts = process.env.STUDIO_RECEIPTS === "1";
let tails = 0,
  secondOk = 0,
  secondBlocked = 0;
const calendar = process.env.STUDIO_CALENDAR === "1";
const reasons = new Map();
let conflicts = 0,
  accepted = 0,
  rejected = 0,
  groups = 0;
for (let seed = Number(process.env.STUDIO_FROM || 1); seed <= trials; seed++) {
  let state = seed;
  const pick = (arr) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return arr[Math.floor((state / 4294967296) * arr.length)];
  };
  const data = sample(),
    p = data.projects[0],
    keys = ["a", "b", "c", "d", "e", "f"];
  data.projects = [p];
  data.calendar = { [day(6)]: false, [day(9)]: true };
  data.people[2].windows = [{ from: day(5), to: day(5), rate: 0.39 }];
  Object.assign(p, {
    from: day(1),
    to: day(31),
    features: [],
    marks: [],
    phases: [],
    rootTasks: keys.map((id, i) => ({
      id,
      name: named ? special[i] : id,
      days: 0.47,
      rate: 0.47,
      owner: i < 4 ? "p2" : "",
      start: i < 2 ? day(4 + i) : "",
    })),
    studio: {
      order: keys,
      batches: [
        ["a", "b"],
        ["c", "d"],
      ],
      fixed: [],
    },
  });
  if (process.env.STUDIO_PROFILES === "1") {
    p.rootTasks[0].profile = [0.12, 0, 0.35];
    p.rootTasks[2].profile = [0.17, 0.3];
    p.rootTasks[4].profile = [0.22, 0.25];
  }
  if (process.env.STUDIO_EXISTING_FIXED) {
    for (const [i, owner, rate, to, count] of [
      [4, "p2", 0.2, 5, 2],
      [5, "p0", 0.17, 8, 4],
    ]) {
      const t = p.rootTasks[i];
      delete t.profile;
      Object.assign(t, {
        start: day(4),
        owner,
        rate,
        days: Number((count * rate).toFixed(2)),
      });
      p.studio.fixed.push({ id: t.id, from: day(4), to: day(to), rate });
    }
  }
  if (mixed) {
    const q = {
      ...structuredClone(p),
      id: "prior",
      name: "外部工作",
      rootTasks: [
        {
          id: "lead",
          name: "前置",
          owner: "p0",
          start: day(4),
          days: 0.72,
          rate: 0.5,
          profile: [0.22, 0, 0.5],
        },
        {
          id: "after",
          name: "维护",
          owner: "p2",
          start: day(7),
          days: 0.92,
          rate: 0.7,
          profile: [0.29, 0.63],
        },
        {
          id: "others",
          name: "预留",
          owner: "p3",
          start: day(8),
          days: 1,
          rate: 1,
        },
      ],
    };
    delete q.studio;
    if (seed % 2 === 0)
      p.rootTasks.at(-1).predecessors = [{ id: "lead", lag: 0 }];
    data.projects.push(q);
  }
  const base = { data, pid: p.id, day: day(1), revision: 2 };
  const session = process.env.STUDIO_PREVIEW_SESSION
    ? createPreviewSession(data, p, base.day)
    : undefined;
  let current = data,
    actions = [];
  const snapshot = structuredClone(data);
  for (let i = 0; i < stepsPerTrial; i++) {
    const project = current.projects[0],
      layout = project.studio,
      id = pick(keys),
      ids = layout.batches.find((b) => b.includes(id)) || [id],
      target = pick(keys.filter((k) => k !== id));
    const owner = pick(["p0", "p2"]),
      start = day(pick([4, 5, 7, 8, 9, 11, 12, 13]));
    const edges = project.rootTasks.flatMap((t) =>
      (t.predecessors || []).map((e) => ({
        kind: "unlink",
        id: e.id,
        target: t.id,
      })),
    );
    const available = layout.order.filter(
      (k) =>
        !layout.batches.some((b) => b.includes(k)) &&
        !layout.fixed.some((f) => f.id === k),
    );
    const combined = available.filter((k) => k === id || k === target);
    const raw = pick([
      // Opt in so existing seed numbers still reproduce the same operations.
      ...(estimates
        ? Array.from({ length: 6 }, () => ({
            kind: "effort",
            id,
            days: pick([0.15, 0.2, 0.29, 0.47, 0.65, 0.8, 1, 1.12, 1.41]),
          }))
        : []),
      ...(mixed
        ? [
            { kind: "assign", ids: combined, owner },
            { kind: "release", ids },
            {
              kind: "assign",
              ids: available,
              owner,
            },
          ]
        : []),
      { kind: "priority", id, target },
      { kind: "move", ids, start, refit: pick([false, true]) },
      { kind: "split", id, mode: pick(["one", "all", "detach"]) },
      { kind: "merge", id, target },
      { kind: "move", ids, start },
      { kind: "assign", ids, owner },
      { kind: "release", ids },
      {
        kind: "fix",
        id,
        owner,
        from: start,
        to: day(15),
        rate: pick([0.01, 0.18, 0.35]),
      },
      { kind: "link", id, target },
      ...(edges.length ? [pick(edges)] : []),
    ]);
    freezePlan(current);
    const before = structuredClone(current);
    let command, next;
    try {
      command = captureIntent(raw, layout, project);
      next = run(current, p.id, base.day, command);
    } catch (e) {
      assert.deepEqual(current, before);
      assert.ok(
        e instanceof Error &&
          !(e instanceof TypeError) &&
          !(e instanceof RangeError),
        String(e),
      );
      rejected++;
      continue;
    }
    assert.deepEqual(current, before);
    if (session) {
      const ctx = session.board(project);
      const tag = JSON.stringify({ seed, step: i, raw });
      const expected = next.projects[0];
      if (raw.kind === "move") {
        const ghost = session.preview(ctx, raw);
        assert.deepEqual(ghost.project, expected, tag);
        assert.equal(
          session.resolve(ctx, { ...raw, ids: raw.ids.slice() }),
          ghost.project,
          tag,
        );
        // The final pointer position can differ from the last preview.
        const drop = { ...raw, start: day(14) };
        let actual;
        try {
          actual = run(current, p.id, base.day, drop).projects[0];
        } catch (e) {
          assert.throws(() => session.resolve(ctx, drop), {
            message: e.message,
          });
        }
        if (actual) assert.deepEqual(session.resolve(ctx, drop), actual, tag);
      }
      assert.deepEqual(session.resolve(ctx, command), expected, tag);
      assert.equal(
        session.signature(expected),
        projectSignature(expected),
        tag,
      );
      assert.equal(
        session.changed(expected),
        projectSignature(expected) !== projectSignature(p),
        tag,
      );
      assert.deepEqual(current, before, tag);
    }
    if (projectSignature(next.projects[0]) === projectSignature(project))
      continue;
    if (projectSignature(project) === projectSignature(p)) actions = [];
    actions.push(recordResult(command, next.projects[0]));
    const persisted = JSON.parse(JSON.stringify(next));
    try {
      assert.deepEqual(validate(persisted, before), persisted);
    } catch (error) {
      console.log({ seed, step: i, raw });
      throw error;
    }
    accepted++;
    current = next;
  }
  assert.deepEqual(data, snapshot);
  try {
    const past = [];
    const restored = replay(
      base,
      JSON.parse(JSON.stringify(actions)),
      true,
      past,
    );
    assert.equal(
      projectSignature(restored.project),
      projectSignature(current.projects[0]),
    );
    if (named) {
      const title = studioLabels(indexTree(p));
      const describe = (cmd) => receiptAction(cmd, title);
      assert.deepEqual(restored.actions.map(describe), actions.map(describe));
      for (const cmd of actions) {
        kinds.add(cmd.kind);
        assert.ok(!describe(cmd).includes("undefined"));
        captions++;
      }
    }
    assert.equal(past.length, Math.min(30, actions.length));
    if (receipts && restored.actions.length > 1) {
      const cuts = new Set([
        1,
        Math.floor(restored.actions.length / 2),
        restored.actions.length - 1,
      ]);
      for (const cut of cuts) {
        const prefix = replay(base, restored.actions.slice(0, cut), true);
        const received = structuredClone(base);
        received.revision++;
        received.data.projects[0] = structuredClone(prefix.project);
        reconcileStudio(base.data, received.data);
        received.data = validate(
          JSON.parse(JSON.stringify(received.data)),
          base.data,
        );
        const remaining = rebaseActions(base, restored, cut);
        const rebuilt = [];
        const { draft: combined, steps } = replayWithSteps(
          received,
          remaining,
          false,
          rebuilt,
        );
        assert.ok(
          steps.every((step, i) => step > cut && (!i || step > steps[i - 1])),
        );
        assert.equal(steps.length, combined.actions.length);
        assert.equal(rebuilt.length, Math.min(30, steps.length));
        const reopened = replay(
          received,
          JSON.parse(JSON.stringify(combined.actions)),
          true,
        );
        assert.equal(
          projectSignature(combined.project),
          projectSignature(reopened.project),
          "reopen cut " + cut,
        );
        assert.equal(
          projectSignature(combined.project),
          projectSignature(restored.project),
          "cut " + cut,
        );
        tails++;
      }
    }
    const compact = rebaseActions(base, restored);
    const fast = rebaseActions(base, { ...restored, past });
    const detached = rebaseActions(base, {
      ...restored,
      past: structuredClone(past),
    });
    assert.deepEqual(detached, compact);
    const fastResult = replay(base, fast);
    assert.equal(
      projectSignature(fastResult.project),
      projectSignature(restored.project),
    );
    const other = structuredClone(base);
    other.revision++;
    other.data.projects[0].name += "（新）";
    const result = replay(other, compact);
    assert.equal(
      projectSignature(replay(other, fast).project),
      projectSignature(result.project),
    );
    assert.equal(
      projectSignature(result.project),
      projectSignature({
        ...current.projects[0],
        name: other.data.projects[0].name,
      }),
    );
    // Replay on an independently edited group and re-open its stored commands.
    const remote = structuredClone(base);
    remote.revision++;
    if (calendar) {
      remote.data.calendar = {
        [day(3)]: true,
        [day(4)]: false,
        [day(6)]: true,
        [day(9)]: false,
        [day(10)]: true,
        [day(13)]: false,
      };
      remote.data.people[2].windows = [
        { from: day(5), to: day(7), rate: 0.62 },
      ];
    }
    remote.data.projects.push({
      ...structuredClone(p),
      id: "other",
      name: "外部值守",
      studio: undefined,
      rootTasks: ["p0", "p2"].map((owner, index) => ({
        id: "duty" + index,
        name: "值守" + index,
        owner,
        start: day(index + 4),
        days: index ? 0.57 : 0.82,
        rate: index ? 0.57 : 0.82,
      })),
      overheads: [
        {
          id: "charge",
          name: "分摊",
          owner: "p2",
          scope: "project",
          mode: "fixed",
          days: 1.12,
        },
      ],
    });
    delete remote.data.projects.at(-1).studio;
    if (mixed) {
      remote.data.projects[1].rootTasks[0].profile = [0.5, 0, 0.22];
      remote.data.projects[1].rootTasks[1].start = day(12);
    }
    if (process.env.STUDIO_EXISTING_FIXED)
      remote.data = validate(
        JSON.parse(JSON.stringify(remote.data)),
        base.data,
      );
    if (process.env.STUDIO_REMOTE_ORDER === "1") {
      // Keep the original batches intact. Include both internal reordering
      // and moving another intact batch between the selected tasks.
      const [id, target] = pick([
        ["a", "b"],
        ["d", "c"],
        ["e", "a"],
        ["f", "b"],
        ["c", "a"],
        ["b", "d"],
        ["e", "f"],
      ]);
      remote.data = run(remote.data, remote.pid, remote.day, {
        kind: "priority",
        id,
        target,
      });
      assert.deepEqual(
        validate(JSON.parse(JSON.stringify(remote.data)), base.data),
        remote.data,
      );
    }
    const protect = process.env.STUDIO_REMOTE_TASK === "1";
    if (protect) {
      const [a, b, c, d, e, f] = remote.data.projects[0].rootTasks;
      switch (seed % 6) {
        case 0:
          a.profile = [0.17, 0.3];
          break;
        case 1:
          b.start = day(12);
          break;
        case 2:
          c.days = 0.55;
          break;
        case 3:
          d.rate = 0.31;
          break;
        case 4:
          e.owner = "p0";
          break;
        case 5:
          // An existing fixed booking must move with its interval.
          if (process.env.STUDIO_EXISTING_FIXED)
            remote.data = run(remote.data, remote.pid, remote.day, {
              kind: "fix",
              id: f.id,
              owner: "p2",
              from: day(15),
              to: day(20),
              rate: f.rate,
            });
          else Object.assign(f, { owner: "p2", start: day(15) });
          break;
      }
      remote.data = validate(
        JSON.parse(JSON.stringify(remote.data)),
        base.data,
      );
    }
    let original = base.data.projects[0],
      pending = fast;
    const late = process.env.STUDIO_LATE === "1";
    if (late && restored.actions.length > 1) {
      const cut = 1 + (seed % (restored.actions.length - 1));
      const acknowledged = structuredClone(base.data);
      original = structuredClone(
        replay(base, restored.actions.slice(0, cut), true).project,
      );
      acknowledged.projects[0] = original;
      remote.revision++;
      remote.data.projects[0] = structuredClone(original);
      try {
        remote.data = validate(
          JSON.parse(JSON.stringify(remote.data)),
          acknowledged,
        );
      } catch (e) {
        // A change of working days can leave an existing fixed period empty.
        if (!/没有工作日/.test(e.message)) throw e;
        remote.data.calendar = structuredClone(base.data.calendar);
        remote.data = validate(
          JSON.parse(JSON.stringify(remote.data)),
          acknowledged,
        );
      }
      pending = rebaseActions(base, restored, cut);
      tails++;
    }
    if (process.env.STUDIO_AFTER_ACK && late) {
      const project = remote.data.projects[0];
      const id = pick(keys);
      const ids = project.studio.batches.find((g) => g.includes(id)) || [id];
      const owner = pick(["p0", "p2"]);
      const candidates = [
        { kind: "move", ids, start: day(14), refit: true },
        { kind: "assign", ids, owner },
        { kind: "release", ids },
        { kind: "priority", id, target: pick(keys.filter((k) => k !== id)) },
      ];
      for (let i = 0; i < candidates.length; i++) {
        let changed;
        try {
          changed = run(
            remote.data,
            remote.pid,
            remote.day,
            candidates[(seed + i) % candidates.length],
          );
        } catch (err) {
          if (err instanceof TypeError || err instanceof RangeError) throw err;
          continue;
        }
        if (projectSignature(project) === projectSignature(changed.projects[0]))
          continue;
        remote.data = validate(
          JSON.parse(JSON.stringify(changed)),
          remote.data,
        );
        break;
      }
    }
    let editedLoad;
    if (process.env.STUDIO_TAIL_LOAD) {
      const project = remote.data.projects[0];
      const fixed = new Set(project.studio.fixed.map((f) => f.id));
      const candidates = project.rootTasks.filter((t) => !fixed.has(t.id));
      if (candidates.length) {
        const task = pick(candidates);
        editedLoad = task.id;
        const before = structuredClone(remote.data);
        if (seed % 3 === 0) {
          task.days = Number((task.days + 0.13).toFixed(2));
        } else if (seed % 3 === 1) {
          task.rate = 0.88;
        } else {
          task.profile = [0, Math.min(0.01, task.rate)];
        }
        remote.data = validate(JSON.parse(JSON.stringify(remote.data)), before);
      }
    }
    const crossDay = process.env.STUDIO_CROSS_DAY === "1";
    if (crossDay) {
      remote.day = day(4 + (seed % 9));
      if (seed % 2 === 0)
        remote.data.projects[0].freezeUntil = day(4 + (seed % 11));
    }
    const saved = structuredClone(remote);
    let adjusted;
    try {
      adjusted = replay(remote, pending);
    } catch (error) {
      assert.match(error.message, /第 [0-9]+ 步未完成/);
      const reason = error.message
        .replace(/^.*?步未完成[。 ]*/, "")
        .replaceAll(/[0-9.-]+/g, "#");
      if (!reasons.has(reason)) reasons.set(reason, { seed, count: 0 });
      reasons.get(reason).count++;
      conflicts++;
    }
    assert.deepEqual(remote, saved);
    if (adjusted) {
      if (protect || late || crossDay) {
        const booking = ({ owner, start, days, rate, profile }) => [
          owner,
          start,
          days,
          rate,
          profile,
        ];
        for (const id of keys) {
          if (id === editedLoad) {
            const load = (p) =>
              booking(p.rootTasks.find((t) => t.id === id)).slice(2);
            assert.deepEqual(
              load(adjusted.project),
              load(saved.data.projects[0]),
              "另一端已编辑的工作量和曲线 " + id,
            );
          }
          if (crossDay) {
            const stamp = saved.data.projects[0].freezeUntil;
            const loads = (project) =>
              schedule(
                project.rootTasks.find((t) => t.id === id),
                saved.data.calendar,
              ).slots.filter(
                (s) => s.day < remote.day || (stamp && s.day <= stamp),
              );
            const prior = loads(saved.data.projects[0]),
              after = loads(adjusted.project);
            assert.deepEqual(after, prior, "保护日期投入 " + id);
            if (prior.length)
              assert.equal(
                adjusted.project.rootTasks.find((t) => t.id === id).owner,
                saved.data.projects[0].rootTasks.find((t) => t.id === id).owner,
                "保护日期负责人 " + id,
              );
          }
          // A single refit of an active batch asks to use the latest capacity
          // for every member, including one that happened to keep its old dates.
          const moves = pending.filter(
            (c) => c.kind === "move" && c.ids.includes(id),
          );
          if (
            moves.length === 1 &&
            moves[0].refit &&
            moves[0].intent?.scheduled &&
            restored.project.rootTasks.find((t) => t.id === id)?.start
          )
            continue;
          const at = (p) => [
            booking(p.rootTasks.find((t) => t.id === id)),
            p.studio?.fixed.find((f) => f.id === id),
          ];
          if (
            JSON.stringify(at(original)) !==
            JSON.stringify(at(restored.project))
          )
            continue;
          assert.deepEqual(
            at(adjusted.project),
            at(saved.data.projects[0]),
            "原草稿净排期未变 " + id,
          );
        }
      }
      const stored = replay(
        remote,
        JSON.parse(JSON.stringify(adjusted.actions)),
        true,
      );
      assert.equal(
        projectSignature(stored.project),
        projectSignature(adjusted.project),
      );
      if (process.env.STUDIO_REPEAT) {
        const renamed = structuredClone(remote);
        renamed.revision++;
        renamed.data.projects.at(-1).name += "改名";
        const again = replay(renamed, rebaseActions(remote, stored));
        assert.equal(
          projectSignature(again.project),
          projectSignature(stored.project),
        );
        const history = [];
        const rebuilt = replay(
          renamed,
          JSON.parse(JSON.stringify(again.actions)),
          true,
          history,
        );
        assert.equal(
          projectSignature(rebuilt.project),
          projectSignature(again.project),
        );
        assert.equal(history.length, Math.min(30, again.actions.length));
        if (process.env.STUDIO_AFTER_ACK) {
          for (const undo of history) {
            const back = replay(
              renamed,
              JSON.parse(JSON.stringify(undo.actions)),
              true,
            );
            assert.equal(
              projectSignature(back.project),
              projectSignature(undo.project),
            );
            const group = {
              ...renamed.data,
              projects: [back.project, ...renamed.data.projects.slice(1)],
            };
            assert.deepEqual(
              validate(JSON.parse(JSON.stringify(group)), renamed.data),
              group,
            );
          }
        }
      }
      if (process.env.STUDIO_SECOND) {
        const later = structuredClone(remote);
        later.revision++;
        const other = later.data.projects.at(-1);
        other.phases = [
          { id: "startRange", name: "第一期", date: day(1), color: 0 },
          {
            id: "otherRange",
            name: "第二期",
            date: day(4 + (seed % 8)),
            color: 1,
          },
        ];
        other.overheads = [
          {
            id: "charge",
            name: "分段值守",
            owner: seed % 2 ? "p2" : "p0",
            mode: "phases",
            scope: "project",
            rates: { startRange: 0.08, otherRange: 0.57 },
          },
        ];
        other.rootTasks[0].start = day(8);
        later.data = validate(
          JSON.parse(JSON.stringify(later.data)),
          remote.data,
        );
        const expected = structuredClone(later.data);
        const nextCommands = rebaseActions(remote, stored);
        let next;
        try {
          next = replay(later, nextCommands);
        } catch (error) {
          assert.match(error.message, /第 [0-9]+ 步未完成/);
          secondBlocked++;
        }
        assert.deepEqual(later.data, expected);
        if (next) {
          secondOk++;
          const result = JSON.parse(
            JSON.stringify({
              ...later.data,
              projects: [next.project, ...later.data.projects.slice(1)],
            }),
          );
          assert.deepEqual(validate(result, later.data), result);
          assert.deepEqual(
            result.projects.slice(1),
            expected.projects.slice(1),
          );
          const restoredNext = replay(
            later,
            JSON.parse(JSON.stringify(next.actions)),
            true,
          );
          assert.equal(
            projectSignature(restoredNext.project),
            projectSignature(next.project),
          );
          const commandAgain = rebaseActions(later, restoredNext);
          const final = replay(later, commandAgain);
          assert.equal(
            projectSignature(final.project),
            projectSignature(next.project),
          );
        }
      }
      const output = JSON.parse(
        JSON.stringify({
          ...remote.data,
          projects: [adjusted.project, ...remote.data.projects.slice(1)],
        }),
      );
      assert.deepEqual(validate(output, remote.data), output);
      assert.deepEqual(output.projects.slice(1), saved.data.projects.slice(1));
    }
    groups++;
  } catch (error) {
    console.log({
      seed,
      actions: actions.map((action) => action.kind),
    });
    throw error;
  }
}
console.log({
  ...(named && { captions, kinds: [...kinds] }),
  stepsPerTrial,
  estimates,
  mixed,
  calendar,
  tails,
  groups,
  accepted,
  rejected,
  conflicts,
  secondOk,
  secondBlocked,
});
if (process.env.STUDIO_REPORT)
  console.log(
    [...reasons].sort((a, b) => b[1].count - a[1].count).slice(0, 15),
  );
