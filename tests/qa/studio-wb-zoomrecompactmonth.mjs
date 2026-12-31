import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const external = !!process.env.STUDIO_RECOMPACT_EXTERNAL;
const results = [];
const ack = !!process.env.STUDIO_RECOMPACT_ACK;
const link = !!process.env.STUDIO_RECOMPACT_LINK;
for (const mode of ["second", "first", "secondWithReload"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-11" });
      if (external) {
        data.projects.push({
          ...p,
          id: "other",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[3],
              id: "ext",
              owner: "p0",
              start: "2027-02-01",
              days: 1.95,
              profile: [0.75, 0.95, 0.25],
            },
          ],
        });
      }
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ row, btn, dialog, openStudio, page, read, save, rebase }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      const remote = async (day) => {
        const data = (await read()).data;
        data.calendar[day] = true;
        if (external && day === "2027-02-06")
          data.projects[1].rootTasks[0].profile = [0.4, 0.8, 0.75];
        await save(data);
        await rebase();
      };
      const state = () =>
        page.evaluate(() => {
          const k = Object.keys(sessionStorage).find(
            (k) => k.startsWith("sx-studio-") && !k.endsWith(":hints"),
          );
          const m = JSON.parse(sessionStorage.getItem(k));
          return [
            m?.revision,
            m?.undoFrom ?? 0,
            m?.actions.map((a) => a.kind),
            m?.hints.groups,
          ];
        });
      await choose("a");
      await btn("下月").click();
      await row("b").locator(".studioPick").click();
      await btn("分给林晓").click();
      await btn("上月").click();
      await choose("b");
      const initial = await field.inputValue();
      assert.equal(initial, "2027-02-01");
      let pending;
      if (ack) {
        await page.route("**/api/plan", (route) => {
          const data = route.request().postDataJSON();
          if (data.op === "save" && !pending) {
            pending = { url: route.request().url(), data };
            return route.abort("failed");
          }
          return route.continue();
        });
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.locator("[data-save-pending=true]").waitFor();
        await page.keyboard.press("Escape");
      }
      if (link) {
        await btn("连依赖").click();
        await choose("a");
        await choose("b");
        await btn("依赖 1").waitFor();
        if (await btn("结束连线").isVisible()) await btn("结束连线").click();
      } else {
        await choose("a");
        await field.fill("2027-01-12");
        await btn("整体平移").click();
      }
      for (let i = 0; i < 30; i++)
        await row("c")
          .locator(".studioRank")
          .press(i % 2 ? "ArrowUp" : "ArrowDown");
      if (ack) {
        const response = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(response.status(), 200);
        await rebase();
      } else await remote("2027-01-30");
      console.log(mode, "compressed", await state());
      if (mode === "secondWithReload") {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
      }
      if (mode !== "first") await remote("2027-02-06");
      await choose("b");
      const preUndo = await field.inputValue();
      await btn("撤销").click();
      assert.ok(await btn("撤销").isDisabled());
      await choose("b");
      const postUndo = await field.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read(),
        p = latest.data.projects[0];
      console.log(
        JSON.stringify({
          mode,
          initial,
          preUndo,
          postUndo,
          saved: p.rootTasks[1].start,
          revision: latest.revision,
        }),
      );
      assert.equal(latest.revision, mode === "first" ? 4 : 5);
      assert.equal(p.rootTasks[0].start, "2027-01-11");
      assert.equal(p.rootTasks[1].predecessors?.length ?? 0, 0);
      if (external) {
        assert.deepEqual(
          latest.data.projects[1].rootTasks[0].profile,
          mode === "first" ? [0.75, 0.95, 0.25] : [0.4, 0.8, 0.75],
        );
        assert.deepEqual(
          schedule(p.rootTasks[1], latest.data.calendar).slots.map((s) => [
            s.day,
            s.load,
          ]),
          [
            ["2027-02-01", mode === "first" ? 0.25 : 0.6],
            ["2027-02-02", mode === "first" ? 0.05 : 0.2],
            ["2027-02-03", mode === "first" ? 0.7 : 0.2],
          ],
        );
      }
      results.push([preUndo, postUndo, p.rootTasks[1].start]);
    },
  );
for (const result of results)
  assert.deepEqual(result, Array(3).fill("2027-02-01"));
