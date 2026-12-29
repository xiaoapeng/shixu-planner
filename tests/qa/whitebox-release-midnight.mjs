import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import { today } from "../../src/runtime.ts";
import { add } from "../../src/domain/plan.ts";
import assert from "node:assert/strict";
for (const deliver of [false, true])
  for (const cross of [false, true])
    await withGroup(async ({ seed, page, read, api, url, group }) => {
      const current = today(),
        day = add(current, -1),
        data = sample(),
        p = data.projects[0];
      data.projects = [p];
      p.features = [];
      data.calendar = Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [add(day, i - 4), true]),
      );
      p.rootTasks = [
        {
          id: "a",
          name: "跨日确认",
          start: day,
          days: 5,
          rate: 1,
          owner: "p0",
          delivery: { strategy: "after", repair: 2, testDays: 1, unit: "work" },
        },
      ];
      const label = deliver ? "完整交付" : "开发准出",
        key = deliver ? "freeRepair" : "freeDevelopment";
      if (deliver) {
        p.rootTasks[0].start = add(day, -3);
        p.rootTasks[0].delivery.actual = add(day, -1);
      }
      await seed(data);
      const v = await read();
      await api("bind", {
        group,
        account: v.me.id,
        person: "p0",
        revision: v.revision,
      });
      const before = await read();
      const boundary = new Date(current + "T00:00:00+08:00").getTime();
      await page.clock.install({ time: new Date(boundary - 60000) });
      await page.clock.pauseAt(new Date(boundary + (cross ? -2000 : 2000)));
      await page.goto(
        url +
          "/?" +
          new URLSearchParams({ group, project: p.id, view: "mine" }),
      );
      await page.getByRole("button", { name: "全部", exact: true }).click();
      await page.locator(".mineEntry").filter({ hasText: "跨日确认" }).click();
      const d = page.getByRole("dialog");
      await d.getByRole("button", { name: label, exact: true }).click();
      const promised = await d.locator(".wlRelease").innerText();
      await d.locator(".wlRelease input").check();
      const gate = Promise.withResolvers(),
        sent = Promise.withResolvers();
      await page.route("**/api/plan", async (r) => {
        if (r.request().postDataJSON()?.op === "transition") {
          sent.resolve(r.request().postDataJSON());
          await gate.promise;
        }
        await r.continue();
      });
      const reply = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON()?.op === "transition",
      );
      await d
        .getByRole("button", { name: "确认" + label, exact: true })
        .click();
      const body = await sent.promise;
      try {
        if (cross) await page.clock.fastForward(4100);
      } finally {
        gate.resolve();
      }
      const res = await reply;
      const out = await read();
      const saved = out.data.projects[0].rootTasks[0].delivery;
      console.log({
        label,
        cross,
        promised,
        date: body.day,
        code: res.status(),
        cutoff: saved[key],
        revision: out.revision,
      });
      assert.ok(promised.includes(cross ? "2 人日" : "1 人日"));
      if (cross) {
        assert.equal(res.status(), 409);
        assert.equal(out.revision, before.revision);
        assert.equal(
          out.work.events?.length ?? 0,
          before.work.events?.length ?? 0,
        );
        assert.equal(body.releasePreviewDay, day);
        await d.getByText(/原释放选择已失效/).waitFor();
        const confirm = d.getByRole("button", {
          name: "确认" + label,
          exact: true,
        });
        assert.ok(await confirm.isDisabled());
        assert.match(await d.locator(".wlRelease").innerText(), /1 人日/);
        await d.locator(".wlRelease input").check();
        await confirm.click();
        await d.waitFor({ state: "hidden" });
        const retry = await read();
        assert.equal(retry.revision, before.revision + 1);
        const next = retry.data.projects[0].rootTasks[0];
        assert.equal(next.delivery[key], current);
        assert.equal(deliver ? next.actual : next.delivery.actual, day);
        assert.equal(
          retry.work.events.length,
          (before.work.events?.length ?? 0) + 1,
        );
      } else {
        assert.equal(saved[key], current);
        assert.equal(res.status(), 200);
      }
    });
