import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import { makeStudio } from "../../src/ui/studio/draft.ts";
import { createServer } from "vite";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const cpu = process.threadCpuUsage ?? process.cpuUsage;
const instant = () => {
  const t = cpu();
  return (t.user + t.system) / 1000;
};
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
  appType: "custom",
});
try {
  const { Context } = await server.ssrLoadModule("/src/ui/common.tsx"),
    { Changes } = await server.ssrLoadModule(
      "/src/ui/studio/StudioDetails.tsx",
    );
  for (const years of [0, 3]) {
    const d = sample(),
      [p] = d.projects;
    d.projects = [p];
    d.calendar = {};
    for (
      let t = Date.UTC(2027, 0, 1);
      t < Date.UTC(2027 + years, 0, 1);
      t += 86400000
    ) {
      const date = new Date(t);
      d.calendar[date.toISOString().slice(0, 10)] = ![0, 6].includes(
        date.getUTCDay(),
      );
    }
    const jobs = (year, owner) =>
      Array.from({ length: 300 }, (_, i) => ({
        id: "t" + i,
        name: "任务" + i,
        owner,
        start: year + "-01-0" + (4 + Math.floor(i / 100)),
        days: 0.01,
        rate: 0.01,
      }));
    Object.assign(p, {
      from: "2027-01-01",
      to: "2029-12-31",
      phases: [],
      marks: [],
      features: [],
      rootTasks: jobs(2027, d.people[0].id),
    });
    const data = validate(d),
      original = makeStudio(data, data.projects[0], "2027-01-04");
    p.rootTasks = jobs(2029, d.people[1].id);
    const next = validate(d),
      ctx = makeStudio(next, next.projects[0], "2027-01-04");
    const render = () =>
      renderToStaticMarkup(
        h(
          Context.Provider,
          { value: { s: { me: { manager: true } } } },
          h(Changes, { original, ctx, disabled: false, save: () => {} }),
        ),
      );
    const samples = [];
    for (let k = 0; k < 4; k++) {
      const start = instant(),
        html = render();
      if (k) samples.push(instant() - start);
      const delays = [...html.matchAll(/较原计划晚 (\d+) 工作日/g)].map(
        (m) => +m[1],
      );
      assert.deepEqual(delays, Array(300).fill(523));
    }
    let reads = 0;
    const day = "2028-05-04",
      value = next.calendar[day];
    if (years)
      Object.defineProperty(next.calendar, day, {
        enumerable: true,
        get() {
          reads++;
          return value;
        },
      });
    assert.equal((render().match(/较原计划晚 523 工作日/g) ?? []).length, 300);
    console.log({
      years,
      reads,
      ms: +samples.sort((a, b) => a - b)[1].toFixed(2),
    });
  }
} finally {
  await server.close();
}
