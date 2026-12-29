import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
// Simulate a foreground tab noticing a stale deadline after another tab
// has extended this same login. Use real reads and writes throughout.
for (const op of ["progress", "logEffort"])
  await withGroup(async ({ seed, page, group, api, read, url }) => {
    await seed(sample());
    const { me, revision } = await read();
    await api("bind", { group, revision, person: "p2", account: me.id });
    const start = (await read()).revision;
    await page.addInitScript(() =>
      window.addEventListener("sx-clock", (e) => {
        window.testClock = e.detail;
      }),
    );
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "mine" }),
    );
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn("全部").click();
    await page
      .locator(".mineEntry")
      .filter({ hasText: "设备注册服务" })
      .click();
    const held = Promise.withResolvers(),
      queued = Promise.withResolvers(),
      poll = Promise.withResolvers();
    let writes = 0,
      reads = 0;
    await page.route("**/api/plan", async (r) => {
      const kind = r.request().postDataJSON().op;
      if (kind === "poll" && writes) await poll.promise;
      if (kind === "read") reads++;
      if (kind !== op) return r.continue();
      writes++;
      const res = await r.fetch();
      queued.resolve(res.status());
      await held.promise;
      await r.fulfill({ response: res });
    });
    try {
      if (op === "progress") {
        await btn("确认开工").click();
        await page.getByLabel("反馈说明").fill("回执延迟");
        await btn("保存反馈").click();
      } else {
        await page.locator(".workLedger summary").click();
        await page.getByLabel("实际人日").fill("0.65");
        await btn("确认实际投入").click();
      }
      assert.equal(await queued.promise, 200);
      const data = (await read()).data;
      const task = data.projects
        .flatMap((p) => p.features)
        .flatMap((f) => f.tasks)
        .find((t) => t.id === "et0");
      task.name = "唤醒后的项目任务";
      await seed(data);
      await page.evaluate(() => {
        const c = window.testClock;
        window.dispatchEvent(
          new CustomEvent("sx-clock", {
            detail: { ...c, now: Date.now(), expiry: Date.now() - 1 },
          }),
        );
      });
      const latest = page
        .locator(".mineEntry")
        .filter({ hasText: "唤醒后的项目任务" });
      await latest.waitFor();
      await page.locator(".sessionLock").waitFor({ state: "hidden" });
      held.resolve();
      await page.waitForTimeout(550);
      const stillLatest = await latest.isVisible();
      console.log({
        op,
        writes,
        reads,
        stillLatest,
        revision: (await read()).revision,
        start,
        toast: await page.locator(".toast").allTextContents(),
      });
      assert.equal((await read()).revision, start + 2);
      assert.equal(writes, 1);
      if (!stillLatest) process.exitCode = 1;
    } finally {
      held.resolve();
      poll.resolve();
    }
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page
      .locator(".mineEntry")
      .filter({ hasText: "唤醒后的项目任务" })
      .waitFor();
  });
