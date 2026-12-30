import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import { dependencyGraph } from "../../src/domain/relations.ts";
import { dependencyLabels } from "../../src/ui/taskLabels.ts";
import { makeStudio } from "../../src/ui/studio/draft.ts";
for (const count of [80, 200])
  for (const chain of [false, true]) {
    const d = sample(),
      [p, q] = d.projects;
    d.calendar = {};
    d.projects = [p, q];
    const ids = [..."abcdefghijklmnopqrst"];
    for (const project of [p, q])
      Object.assign(project, {
        from: "2027-01-01",
        to: "2027-03-31",
        phases: [],
        marks: [],
        features: [],
        rootTasks: [],
      });
    p.rootTasks = Array.from({ length: count }, (_, i) => ({
      id: "task" + i,
      name: "待排" + i,
      days: 0.1,
      rate: 0.1,
      start: "",
      owner: "p2",
      predecessors: ids.slice(-8).map((id) => ({ id, lag: 0 })),
    }));
    q.features = Array.from({ length: 8 }, (_, i) => ({
      id: "f" + i,
      name: "目录  项目组",
      color: 1,
      ...(i ? { parentId: "f" + (i - 1) } : {}),
      tasks: [],
    }));
    q.features.at(-1).tasks = ids.map((id, i) => ({
      id,
      name:
        "验收  评审" +
        ids
          .slice(1, i)
          .map((x) => "（" + (chain ? x : "x") + "）")
          .join(""),
      owner: "p2",
      start: "2027-01-04",
      days: 0.01,
      rate: 0.01,
    }));
    const data = validate(d),
      project = data.projects[0];
    const graph = dependencyGraph(data.projects);
    let reference;
    for (const cache of [false, true]) {
      let reads = 0;
      const times = [];
      for (let round = 0; round < 5; round++) {
        const start = process.threadCpuUsage(),
          raw = dependencyLabels(graph.sources, []).path;
        const paths = new Map();
        reads = 0;
        const result = makeStudio(
          data,
          project,
          p.from,
          data,
          (id, short = false) => {
            const key = id + ":" + Number(short);
            if (!cache || !paths.has(key)) {
              reads++;
              paths.set(key, raw(id, short));
            }
            return paths.get(key);
          },
        );
        const { user, system } = process.threadCpuUsage(start);
        times.push((user + system) / 1000);
        assert.equal(result.issues.size, count);
        if (!reference) reference = result;
        assert.deepEqual(result.issues, reference.issues);
        assert.deepEqual(result.edges, reference.edges);
      }
      console.log({
        count,
        chain,
        cache,
        reads,
        ms: times.sort((a, b) => a - b)[2],
      });
    }
  }
