import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
const before = Date.parse("2027-01-04T23:59:40+08:00");
mock.timers.enable({ apis: ["Date"], now: before });
const same = process.env.STUDIO_LATE_CROSS !== "1";
try {
  await studio(
    (p) => {
      p.name = "项目";
      p.rootTasks = p.rootTasks.slice(0, 2);
      const [a, b] = p.rootTasks;
      Object.assign(a, { owner: "p1", start: "2027-01-04", rate: 0.5 });
      Object.assign(b, {
        owner: "p2",
        start: "2027-01-06",
        predecessors: [{ id: "a", lag: 0 }],
      });
    },
    async ({ btn, page, read, dialog }) => {
      await page.clock.setFixedTime(new Date(before));
      {
        await btn("退出沉浸排期").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const orig = await read();
      const advance = async () => {
        mock.timers.setTime(before + (same ? 3000 : 23000));
        await page.clock.setFixedTime(new Date(Date.now()));
      };
      let pending;
      await page.route("**/api/plan", async (route) => {
        const data = route.request().postDataJSON();
        if (data.op === "save") {
          console.log(data.action, data.studioDay);
          if (data.revision === 2 && !pending) {
            pending = { url: route.request().url(), data };
            return route.abort("failed");
          }
        }
        return route.continue();
      });
      {
        await page.locator('button[aria-label="排期工具"]:visible').click();
        await btn("查看风险", page).click();
        const risk = page.getByRole("dialog", { name: "交付风险" });
        await risk.locator(".riskOptions select").selectOption("a");
        await risk.locator("input[type=number]").fill("1");
        await btn("确认顺延 2 项", risk).click();
      }
      await page
        .getByText(/尚未确认保存|无法确认保存结果/)
        .first()
        .waitFor();
      assert.deepEqual(await read(), orig);
      const risk = page.getByRole("dialog", { name: "交付风险" });
      const delay = risk.locator("input[type=number]");
      await delay.fill("2");
      const late = await page.request.post(pending.url, {
        data: pending.data,
        headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
      });
      assert.equal(late.status(), 200);
      const v3 = await read();
      assert.equal(v3.data.projects[0].rootTasks[0].start, "2027-01-05");
      await advance();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));

      await risk.getByText(/上次顺延已保存/).waitFor();
      assert.equal(await delay.inputValue(), "2");
      assert.deepEqual(await read(), v3);
      const apply = btn("确认顺延 2 项", risk);
      assert.ok(await apply.isDisabled());
      const reset = btn("重新计算", risk);
      await reset.evaluate((el) => {
        window.trace = [];
        for (const type of [
          "pointerdown",
          "pointerup",
          "touchstart",
          "touchend",
          "click",
          "focusout",
        ])
          document.addEventListener(
            type,
            (e) => {
              const box = el.getBoundingClientRect();
              window.trace.push([
                e.type,
                e.target.tagName,
                e.target.textContent.slice(0, 17),
                e.clientX,
                e.clientY,
                Math.round(box.x),
                Math.round(box.y),
              ]);
            },
            true,
          );
      });
      if (process.env.STUDIO_PREBLUR === "1") await delay.blur();
      await reset[
        process.env.WB_TAP !== "0" && process.env.WB_MOBILE === "1"
          ? "tap"
          : "click"
      ]();
      console.log(
        "trace",
        JSON.stringify(await page.evaluate(() => window.trace)),
      );
      const rows = await risk.locator(".riskRow").allInnerTexts();
      console.log(rows);
      assert.match(rows[0], /开始 2027-01-05 → 2027-01-07/);
      assert.match(rows[1], /开始 2027-01-07 → 2027-01-11/);
      assert.deepEqual(await read(), v3);
      console.log("available", await apply.isEnabled());
      assert.ok(await apply.isEnabled(), "点重新计算后应能按新计划确认");
      await apply.click();
      await risk.waitFor({ state: "hidden" });
      const v4 = await read();
      assert.deepEqual(
        v4.data.projects[0].rootTasks.map((t) => t.start),
        ["2027-01-07", "2027-01-11"],
      );
      assert.equal(v4.revision, 4);
    },
    "2027-01-04",
  );
} finally {
  mock.timers.reset();
}
