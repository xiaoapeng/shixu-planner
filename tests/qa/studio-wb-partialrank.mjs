import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const grouped of [true, false])
  for (const drag of [false, "link", "drag", "other"])
    await studio(
      (p) => {
        p.rootTasks.push({ ...p.rootTasks[3], id: "e", name: "任务e" });
        if (grouped) p.rootTasks.forEach((t) => (t.owner = "p2"));
        p.studio = {
          order: ["a", "b", "c", "d", "e"],
          batches: grouped ? [[..."abcde"]] : [],
          fixed: [],
        };
      },
      async ({ row, page, btn, dialog, read, save, rebase, order }) => {
        const rank = (id) => row(id).locator(".studioRank");
        if (drag === "link") {
          await btn("连依赖").click();
          for (const id of ["b", "a"])
            await row(id).locator(".studioName").click();
          await btn("调序并连线").click();
          if (await btn("取消连线").isVisible()) await btn("取消连线").click();
          await btn("依赖 1").click();
          await btn("解除依赖").click();
        } else if (drag) {
          const a = await rank("a").boundingBox(),
            c = await rank("c").boundingBox();
          await page.mouse.move(a.x + 10, a.y + 10);
          await page.mouse.down();
          await page.mouse.move(c.x + 10, c.y + 10, { steps: 9 });
          await page.mouse.up();
          assert.equal((await order()).join(""), "bcade");
          if (drag === "other") await rank("c").press("ArrowDown");
          else await rank("a").press("ArrowUp");
        } else await rank("a").press("ArrowDown");
        await rank("d").press("ArrowDown");
        await rank("d").press("ArrowUp");
        assert.equal((await order()).join(""), "bacde");
        const latest = await read();
        latest.data.projects[0].studio.order = ["a", "b", "c", "e", "d"];
        if (grouped) latest.data.projects[0].studio.batches = [[..."abced"]];
        await save(latest.data);
        await rebase();
        if (await btn("调序并连线").isVisible()) {
          console.log(
            "二次重算",
            await dialog.locator(".studioPanelBody").innerText(),
          );
          await btn("调序并连线").click();
        }
        if (await btn("预览更改").isEnabled()) {
          await btn("预览更改").click();
          console.log({
            drag,
            text: await dialog.locator(".studioPanelBody").innerText(),
          });
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          const saved = (await read()).data.projects[0].studio.order.join("");
          console.log(saved);
          if (saved !== "baced") failed.push({ grouped, drag, saved });
        } else assert.equal((await read()).revision, latest.revision + 1);
      },
    );

assert.deepEqual(failed, []);
