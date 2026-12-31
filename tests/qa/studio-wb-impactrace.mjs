import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const outside = [];
const back = !!process.env.STUDIO_RACE_RETURN;
for (const mode of ["fixed", "locked", "removed"])
  await studio(
    (p) => {
      const [a, b] = p.rootTasks;
      a.owner = "p2";
      a.start = "2027-01-04";
      b.owner = "p0";
      b.start = "2027-01-05";
      b.predecessors = [{ id: "a", lag: 0 }];
      p.studio = { order: ["a", "b", "c", "d"], batches: [], fixed: [] };
    },
    async ({ btn, row, page, save, read, dialog }) => {
      await row("a").locator(".studioBar").press("ArrowRight");
      await btn("预览更改").click();
      if (back) await btn("确认保存").press("Enter");
      else await btn("确认保存").click();
      const impact = page.locator(".impact");
      await impact.waitFor();
      const shift = btn("保存并顺延 1 项", page);
      await shift.waitFor();
      const latest = await read(),
        p = latest.data.projects[0],
        b = p.rootTasks[1];
      if (mode === "fixed")
        p.studio.fixed = [{ id: "b", from: b.start, to: b.start, rate: 1 }];
      if (mode === "locked") b.locked = true;
      if (mode === "removed") delete b.predecessors;
      await save(latest.data);
      const remote = await read();
      if (back) {
        await page.keyboard.press("Escape");
        await impact.waitFor({ state: "hidden" });
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await btn("核对新版本").waitFor({ timeout: 5000 });
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        const status = await dialog.evaluate((el) => ({
          inside: el.contains(document.activeElement),
          active: document.activeElement.tagName,
          name: document.activeElement.ariaLabel,
        }));
        await page.keyboard.press(
          process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab",
        );
        const next = await page.evaluate(
          () =>
            document.activeElement.ariaLabel ||
            document.activeElement.innerText?.slice(0, 20),
        );
        console.log(JSON.stringify({ mode, status, next }));
        if (!status.inside) outside.push(mode);
        assert.deepEqual((await read()).data, remote.data);
        await btn("周").click();
        await btn("全局").click();
      } else {
        await shift.click();
        await impact.waitFor({ state: "hidden" });
      }
      await btn("核对新版本").click();
      assert.deepEqual((await read()).data, remote.data);
      await btn("重算并核对").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      if (mode !== "removed") {
        await impact.waitFor();
        assert.equal(await shift.count(), 0);
        console.log(mode, (await impact.innerText()).slice(-171));
        await btn("保留风险并保存", page).click();
      }
      await dialog.waitFor({ state: "hidden" });
      const final = await read();
      assert.equal(final.revision, remote.revision + 1);
      const next = final.data.projects[0];
      assert.deepEqual(next.rootTasks[1], remote.data.projects[0].rootTasks[1]);
      assert.deepEqual(next.studio.fixed, p.studio.fixed);
      assert.equal(next.rootTasks[0].start, "2027-01-05");
      console.log(mode, "重算后保留后项", next.rootTasks[1].start);
    },
  );

assert.deepEqual(outside, []);
