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
    studio: {
      order: keys,
      batches: grouped ? [[..."ab"], [..."cd"]] : [],
      fixed: [],
    },
  });
  const base = { data, pid: p.id, revision: 2, day: "2026-12-30" };
  function permutations(list) {
    return list.length
      ? list.flatMap((x) =>
          permutations(list.filter((y) => y !== x)).map((arr) => [x, ...arr]),
        )
      : [[]];
  }
  let checks = 0,
    missing = 0,
    lost = 0;
  for (const id of keys)
    for (const target of keys)
      if (id !== target)
        for (const kind of ["priority", "link"]) {
          const raw = [{ kind, id, target }];
          if (kind === "link") raw.push({ kind: "unlink", id, target });
          let local;
          try {
            local = replay(base, raw, true);
          } catch {
            continue;
          }
          const mine = local.project.studio.order.join("");
          if (mine === "abcde") continue;
          const todo = rebaseActions(base, local);
          for (const perm of permutations(grouped ? ["ab", "cd", "e"] : keys)) {
            const remote = perm.join("");
            const latest = structuredClone(base);
            latest.revision++;
            latest.data.projects[0].studio.order = [...remote];
            checks++;
            let result;
            try {
              result = replay(latest, todo);
            } catch (e) {
              if (!/第 .* 步未完成/.test(e.message) && !missing++)
                console.log({
                  id,
                  target,
                  kind,
                  mine,
                  remote,
                  error: e.message,
                });
              continue;
            }
            if (result.linkReview?.length) continue;
            const merged = result.project.studio.order.join("");
            for (const a of keys)
              for (const b of keys)
                if (a < b) {
                  const reversed = (s) => s.indexOf(a) > s.indexOf(b);
                  if (
                    (reversed(mine) || reversed(remote)) !== reversed(merged) &&
                    !lost++
                  )
                    console.log({
                      id,
                      target,
                      kind,
                      mine,
                      remote,
                      merged,
                      a,
                      b,
                    });
                }
          }
        }
  console.log({ grouped, checks, lost, missing });
  process.exitCode ||= lost || missing ? 1 : 0;
}
