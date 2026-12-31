// Four tasks cover all 64 forward dependency subsets and 8 contiguous partitions.
// Add a reverse link or move a row, then compare the result to a fresh read.
import assert from "node:assert/strict";
import {
  moveStudioPriority,
  linkStudioTasks,
  normalizeStudio,
} from "../../src/domain/studioOrder.ts";
const order = ["a", "b", "c", "d"];
const edges = order.flatMap((a, i) => order.slice(i + 1).map((b) => [a, b]));
const canonical = (groups) => groups.map((g) => [...g].sort().join("")).sort();
function permutations(list) {
  return list.length
    ? list.flatMap((id, i) =>
        permutations(list.filter((_, k) => i !== k)).map((tail) => [
          id,
          ...tail,
        ]),
      )
    : [[]];
}
const allOrders = permutations(order);
for (const path of ["direct", "relay", "inherited"]) {
  const summary = { ok: 0, blocked: 0 };
  for (let mask = 0; mask < 64; mask++)
    for (let splits = 0; splits < 8; splits++) {
      const batches = [[order[0]]];
      for (let i = 1; i < 4; i++) {
        if (splits & (1 << (i - 1))) batches.push([]);
        batches.at(-1).push(order[i]);
      }
      const tasks = order.map((id) => ({
        id,
        name: id,
        owner: "zhou",
        start: "",
        days: 1,
        rate: 1,
        predecessors: edges.flatMap(([a, b], k) =>
          id === b && mask & (1 << k) ? [{ id: a, lag: k % 3 }] : [],
        ),
      }));
      const p = {
        id: "p",
        name: "测试",
        from: "2027-01-01",
        to: "2027-01-31",
        phases: [],
        marks: [],
        features: [],
        rootTasks: tasks,
        studio: { order, batches, fixed: [] },
      };
      const data = {
        projects: [p],
        calendar: {},
        people: [
          { id: "zhou", role: "", rate: 1, windows: [], color: 0, name: "周" },
        ],
      };
      // Keep the four-task reference graph independent of the actual relay chain.
      if (path !== "direct") {
        const [q, r] = ["q", "r"].map((id) => ({
          ...p,
          id,
          name: id,
          studio: undefined,
          features: [],
          rootTasks: [],
        }));
        data.projects.push(q, r);
        p.rootTasks = tasks.map((t) => ({
          ...t,
          predecessors: t.predecessors.map((pred) => {
            const k = edges.findIndex(([u, v]) => u === pred.id && v === t.id);
            let id = pred.id;
            for (const project of [q, r]) {
              const key = project.id + k;
              const leaf = {
                id: key,
                name: key,
                owner: "zhou",
                start: "",
                days: 1,
                rate: 1,
              };
              const predecessors = [{ id, lag: 0 }];
              if (path === "relay") {
                project.rootTasks.push({ ...leaf, predecessors });
                id = key;
              } else {
                id = "f" + key;
                project.features.push({
                  id,
                  name: id,
                  color: 0,
                  predecessors,
                  tasks: [leaf],
                });
              }
            }
            return { ...pred, id };
          }),
        }));
      }
      const original = structuredClone(data);
      for (const [x, y] of edges)
        for (const [kind, a, b] of [
          ["link", y, x],
          ["rank", x, y],
          ["rank", y, x],
        ]) {
          const legal = (ids) =>
            tasks.every((t) =>
              t.predecessors.every(
                (pred) => ids.indexOf(pred.id) < ids.indexOf(t.id),
              ),
            );
          const together = (ids) =>
            batches.every((group) => {
              const positions = group.map((id) => ids.indexOf(id));
              return (
                Math.max(...positions) - Math.min(...positions) ===
                group.length - 1
              );
            });
          const left = batches.find((group) => group.includes(a)),
            right = batches.find((group) => group.includes(b));
          const unit = left === right ? [a] : left;
          const rest = order.filter((id) => !unit.includes(id));
          const down = order.indexOf(a) < order.indexOf(b);
          const anchor = left === right ? b : down ? right.at(-1) : right[0];
          const expected = rest.toSpliced(
            rest.indexOf(anchor) + Number(down),
            0,
            ...unit,
          );
          const possible =
            kind === "link"
              ? allOrders.some(
                  (ids) =>
                    legal(ids) &&
                    together(ids) &&
                    ids.indexOf(a) < ids.indexOf(b),
                )
              : legal(expected);
          let result;
          try {
            result = (kind === "link" ? linkStudioTasks : moveStudioPriority)(
              data,
              "p",
              a,
              b,
            );
          } catch (error) {
            assert.ok(
              !possible,
              JSON.stringify({
                mask,
                splits,
                kind,
                a,
                b,
                unexpected: error.message,
              }),
            );
            assert.match(error.message, /前置|依赖|循环|穿插/);
            summary.blocked++;
            continue;
          } finally {
            assert.deepEqual(data, original);
          }
          const q = result.projects[0],
            s = q.studio;
          assert.ok(
            possible,
            JSON.stringify({ path, mask, splits, kind, a, b, s }),
          );
          assert.ok(legal(s.order));
          assert.deepEqual(
            result.projects.slice(1),
            original.projects.slice(1),
          );
          if (kind === "rank") assert.deepEqual(s.order, expected);
          const details = JSON.stringify({ mask, splits, kind, a, b, s });
          assert.deepEqual(
            q.rootTasks.map((t) => t.id),
            order,
            details,
          );
          const groups = batches.filter((group) => group.length > 1);
          const grouped = new Set(groups.flat());
          assert.deepEqual(canonical(s.batches), canonical(groups), details);
          assert.deepEqual(
            s.batches.flat(),
            s.order.filter((id) => grouped.has(id)),
            details,
          );
          assert.deepEqual(normalizeStudio(result, q), s, details);
          for (const t of q.rootTasks)
            for (const pred of t.predecessors ?? [])
              assert.ok(
                s.order.indexOf(pred.id) < s.order.indexOf(t.id),
                details,
              );
          if (kind === "link")
            assert.ok(
              q.rootTasks
                .find((t) => t.id === b)
                .predecessors.some((e) => e.id === a),
              details,
            );
          summary.ok++;
        }
    }
  console.log(path, summary);
}
