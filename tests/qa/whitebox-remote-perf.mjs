import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
// Measure a peer update outside the visible project. Keep timing results
// descriptive: elapsed milliseconds depend on the machine and concurrent load.
const rounds = Number(process.env.WB_REPEAT || 7),
  total = 2500,
  visible = Number(process.env.WB_VISIBLE || 2499);
assert.ok(Number.isInteger(visible) && visible >= 1 && visible < total);
assert.ok(Number.isInteger(rounds) && rounds >= 1);
const median = (xs) => {
  const a = xs.toSorted((x, y) => x - y);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
};
await withGroup(async ({ page, group, url, api, seed, read }) => {
  const data = sample();
  data.projects = data.projects.slice(0, 2);
  data.calendar = {};
  for (const [i, p] of data.projects.entries()) {
    p.features = [];
    p.rootTasks = Array.from(
      { length: i ? total - visible : visible },
      (_, j) => ({
        id: "p" + i + "t" + j,
        name: (i ? "乙" : "甲") + "项目" + j,
        start: i && !j ? "2026-12-28" : "",
        owner: i && !j ? "p2" : "",
        days: 1,
        rate: 1,
        description:
          "核对任务范围和交付内容，复核日期和预计投入，填写验收记录。" +
          i +
          "-" +
          j,
      }),
    );
  }
  await seed(data);
  const peer = await page.context().browser().newPage();
  const { code } = await api("invite", {
    group,
    revision: (await read()).revision,
  });
  const res = await peer.request.post(url + "/member", {
    headers: { origin: url },
    form: {
      mode: "register",
      code,
      name: "协作者",
      password: crypto.randomUUID(),
    },
    maxRedirects: 0,
  });
  assert.equal(res.status(), 303);
  const admin = await read(),
    id = admin.members.find((m) => m.name === "协作者").id;
  const grant = await api("grant", {
    group,
    id,
    revision: admin.revision,
    projects: ["beta"],
  });
  let { revision } = await api("bind", {
    group,
    revision: grant.revision,
    person: "p2",
    account: id,
  });
  await page.addInitScript(() => {
    window.longTasks = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        window.longTasks.push([e.startTime, e.duration]);
    }).observe({ type: "longtask" });
  });
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "tree" }),
  );
  await page
    .locator(".synced")
    .filter({ hasText: "实时同步" })
    .waitFor({ timeout: 20000 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const cpu = async () =>
    1000 *
    (await cdp.send("Performance.getMetrics")).metrics.find(
      (m) => m.name === "ScriptDuration",
    ).value;
  const mark = async () => ({
    start: await page.evaluate(() => performance.now()),
    cpu: await cpu(),
  });
  const measure = async (m) => ({
    js: Math.round(((await cpu()) - m.cpu) * 10) / 10,
    long: await page.evaluate(
      (t) => window.longTasks.filter(([start]) => start >= t).length,
      m.start,
    ),
  });
  const poll = (r) =>
    r.url().endsWith("/api/plan") && r.postDataJSON()?.op === "poll";
  console.log({
    visible,
    total,
    rounds,
    chrome: page.context().browser().version(),
  });
  for (const draft of [false, true]) {
    const title = page.locator('dialog input[maxlength="80"]').first();
    if (draft) {
      await page.locator('[data-tree-id="p0t0"] .childName').click();
      await title.fill("本地未保存草稿");
      await title.press("End");
    }
    for (const op of ["progress", "save"]) {
      const stats = [];
      for (let i = -1; i < rounds; i++) {
        const msg = "更新" + revision;
        if (op === "save") data.projects[1].rootTasks[0].name = msg;
        const body = {
          group,
          revision,
          viewer: id,
          op,
          workSummary: true,
          dualDelivery: true,
          resources: true,
          dependencyTree: true,
          ...(op === "save"
            ? {
                featureTree: true,
                planning: true,
                phaseDependencies: true,
                phaseDeadlines: true,
                action: msg,
                data,
              }
            : {
                task: "p1t0",
                status: revision % 2 ? "active" : "blocked",
                note: msg,
                remaining: 0.5,
              }),
        };
        const marker = await mark();
        const expectedRevision = revision + 1;
        const finished = page.waitForEvent("requestfinished", {
          predicate: async (req) =>
            poll(req) &&
            (await (await req.response()).json()).revision === expectedRevision,
          timeout: 20000,
        });
        const sent = await peer.request.post(url + "/api/plan", {
          headers: { origin: url, "x-shixu": "1" },
          data: body,
        });
        assert.equal(sent.status(), 200);
        revision++;
        const response = await (await finished).response();
        const at = performance.now();
        if (draft) await page.keyboard.press("a");
        const input = draft ? Math.round(performance.now() - at) : 0;
        await page.waitForTimeout(220);
        const step = await measure(marker);
        if (draft) {
          assert.equal(await title.inputValue(), "本地未保存草稿a");
          await page.keyboard.press("Backspace");
          assert.equal(await title.inputValue(), "本地未保存草稿");
        }
        if (i >= 0)
          stats.push({ ...step, input, bytes: (await response.body()).length });
      }
      console.log({
        op,
        draft,
        longRounds: stats.filter((s) => s.long).length,
        jsMs: median(stats.map((s) => s.js)),
        keyMs: draft ? median(stats.map((s) => s.input)) : null,
        pollBytes: median(stats.map((s) => s.bytes)),
      });
    }
    await page.locator(".toast").waitFor();
    await page.waitForTimeout(4000);
    const marker = await mark();
    await page.locator(".toast").waitFor({ state: "hidden", timeout: 3000 });
    await page.waitForTimeout(150);
    console.log({ draft, expiry: await measure(marker) });
  }
  assert.equal((await read()).revision, revision);
  await peer.close();
});
