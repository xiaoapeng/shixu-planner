import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { rebaseActions, replay } from "../../src/ui/studio/draft.ts";
for (const grouped of [false, true]) {
  const data = sample(),
    p = data.projects[0],
    keys = [..."abcde"];
  data.calendar = {};
  data.projects = [p];
  Object.assign(p, {
    from: "2027-01-01",
    to: "2027-01-31",
    phases: [],
    features: [],
    marks: [],
    rootTasks: keys.map((id) => ({
      id,
      name: id,
      owner: grouped ? "p2" : "",
      start: "",
      days: 1,
      rate: 1,
    })),
    studio: { order: keys, batches: grouped ? [keys] : [], fixed: [] },
  });
  const base = { data, pid: p.id, revision: 2, day: "2026-12-30" },
    latest = structuredClone(base);
  latest.revision++;
  latest.data.projects[0].studio.order = [..."abced"];
  if (grouped) latest.data.projects[0].studio.batches = [[..."abced"]];
  const rank = (id, target) => ({ kind: "priority", id, target });
  const local = [..."abc"].flatMap((id) =>
    [..."abc"].filter((k) => k !== id).map((k) => rank(id, k)),
  );
  const plans = local.flatMap((a) => local.map((b) => [a, b]));
  for (const [id, target] of [
    ["b", "a"],
    ["c", "a"],
    ["c", "b"],
  ])
    plans.push([
      { kind: "link", id, target },
      { kind: "unlink", id, target },
    ]);
  let tested = 0,
    conflicts = 0;
  const failed = [];
  for (const [a, b] of plans)
    for (const id of ["d", "e"])
      for (const position of [
        [0, 1],
        [0, 2],
        [0, 3],
        [1, 2],
        [1, 3],
        [2, 3],
      ]) {
        const raw = [a, b];
        for (const index of position)
          raw.splice(index, 0, rank(id, id === "d" ? "e" : "d"));
        const past = [];
        const draft = replay(base, raw, true, past);
        const order = draft.project.studio.order.join("");
        if (order === "abcde") continue;
        assert.ok(order.endsWith("de"));
        const remote = order.slice(0, 3) + "ed";
        for (const history of [undefined, past]) {
          const remaining = rebaseActions(base, { ...draft, past: history });
          tested++;
          let actual;
          try {
            actual = replay(latest, remaining).project.studio.order.join("");
          } catch (e) {
            assert.match(e.message, /第 .* 步未完成/);
            conflicts++;
            continue;
          }
          if (actual !== remote)
            failed.push({ a, b, id, position, order, remote, actual });
        }
      }
  console.log({
    grouped,
    tested,
    conflicts,
    failures: failed.length,
    fromLink: failed.filter((f) => f.a.kind === "link").length,
    example: failed[0],
  });
  assert.equal(failed.length, 0);
}
