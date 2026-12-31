import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const from = "2027-01-04",
  to = process.env.WB_MOBILE === "1" ? "2027-01-06" : "2027-01-08",
  later = "2027-02-16";
const results = [];
const touch = process.env.WB_MOBILE === "1";
const kind = process.env.STUDIO_PROJECT_HANDLE ? "studioHandle" : "studioBar";
for (const drag of [false, true])
  await studio(
    (p, data) => {
      p.from = from;
      p.to = to;
      Object.assign(p.rootTasks[0], { owner: "p0", start: from });
      p.rootTasks[1].owner = "p2";
      p.studio = { order: [..."abcd"], batches: [["a"], ["b"]], fixed: [] };
      data.projects.push({
        ...p,
        id: "q",
        name: "其他",
        studio: undefined,
        rootTasks: [{ ...p.rootTasks[2], id: "ext" }],
      });
    },
    async ({ row, btn, page, dialog, read, save }) => {
      await row("c").locator(".studioRank").press("ArrowDown");
      await btn("全局").click();
      const axis = dialog.locator("[data-axis-ruler]");
      const last = () => axis.getAttribute("data-last");
      assert.equal(await last(), to);
      const refresh = () =>
        page.evaluate(() => window.dispatchEvent(new Event("focus")));
      const initial = (await read()).data;
      const reduced = structuredClone(initial);
      reduced.projects.shift();
      let release;
      if (drag) {
        const r = await row("a")
          .locator("." + kind)
          .boundingBox();
        const target = await dialog
          .locator('[data-studio-day="2027-01-05"]')
          .boundingBox();
        const start = { x: r.x + r.width / 2, y: r.y + r.height / 2, id: 1 },
          end = { ...start, x: target.x + target.width / 2 };
        if (touch) {
          const cdp = await page.context().newCDPSession(page);
          const send = (type, touchPoints) =>
            cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
          console.log({
            start,
            end,
            cell: await axis.getAttribute("data-cell"),
            hit: await page.evaluate(
              ({ x, y }) =>
                document.elementFromPoint(x, y)?.closest("button")?.className,
              start,
            ),
          });
          await send("touchStart", [start]);
          await page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(() => r())),
              ),
          );
          await send("touchMove", [end]);
          await send("touchMove", [{ ...end, x: end.x + 6 }]);
          release = () => send("touchEnd", []);
        } else {
          await page.mouse.move(start.x, start.y);
          await page.mouse.down();
          await page.mouse.move(end.x, end.y, { steps: 4 });
          release = () => page.mouse.up();
        }
        await dialog
          .locator("[data-gesture-active]")
          .first()
          .waitFor({ timeout: 1900 });
      }
      await save(reduced);
      await refresh();
      await page.getByText(/项目已更改，请返回时间轴/).waitFor();
      if (release) await release();
      await save(initial, { restoreDeleted: true });
      await refresh();
      await row("a").waitFor();
      if (await btn("核对新版本").isVisible()) {
        await btn("核对新版本").click();
        await btn("重算并核对").click();
      }
      await row("b").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill(later);
      const before = await last();
      await btn("确认落位").click();
      await btn("全局").click();
      const after = await last();
      console.log({ kind, touch, drag, before, after });
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read(),
        p = latest.data.projects[0];
      assert.equal(latest.revision, 5);
      assert.equal(p.rootTasks[0].start, from);
      assert.equal(p.rootTasks[1].start, later);
      assert.deepEqual(p.studio.order, [..."abdc"]);
      results.push(after);
    },
  );
assert.deepEqual(results, [later, later]);
