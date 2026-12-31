import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = process.env.STUDIO_TWO_FRIDAY || "2027-01-29";
const base = Date.parse(fri + "T00:00:00Z");
assert.equal(new Date(base).getUTCDay(), 5);
const relative = (offset) =>
  new Date(base + offset * 86400000).toISOString().slice(0, 10);
const sat = relative(1),
  mon = relative(3),
  tue = relative(4),
  wed = relative(5);
const finalCalendar = { [sat]: true, [mon]: false };
const finalLoad = { days: 1.95, profile: [0.51, 0.76, 0.68] };
const saved = [];
const placed = !!process.env.STUDIO_TWO_PLACED;
for (const remote of [false, true])
  await studio(
    (p, data) => {
      const [a, b, c, d] = p.rootTasks;
      p.from = relative(-4);
      p.to = relative(7);
      Object.assign(a, { owner: "p0", start: relative(-1) });
      Object.assign(b, {
        owner: "p2",
        days: 0.31,
        predecessors: [{ id: "a", lag: 0 }],
      });
      Object.assign(c, { owner: "p2", days: 0.18 });
      p.rootTasks.push(
        { ...d, id: "e", name: "调序对照" },
        {
          ...d,
          id: "f",
          name: "日常维护",
          owner: "p2",
          start: fri,
          days: 0.69,
          rate: 0.23,
        },
      );
      p.studio = {
        order: [..."abcdef"],
        batches: [["b", "c"]],
        fixed: [{ id: "f", from: fri, to: tue, rate: 0.23 }],
      };
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        studio: { order: ["x"], batches: [["x"]], fixed: [] },
        rootTasks: [
          {
            ...d,
            id: "x",
            owner: "p2",
            start: fri,
            ...(remote
              ? { days: 0.42, profile: [0.11, 0.25, 0.06] }
              : finalLoad),
          },
        ],
      });
      if (!remote) data.calendar = finalCalendar;
    },
    async ({
      page,
      dialog,
      row,
      btn,
      read,
      save,
      rebase,
      openStudio,
      order,
    }) => {
      await row("d").locator(".studioRank").press("ArrowDown");
      await btn("折叠A批").click();
      await row("b").locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await input.fill(fri);
      await dialog.getByLabel("只看相关连线").check();
      await btn("全局").click();
      if (placed) await btn("确认落位").click();
      if (remote) {
        let first = true;
        for (const op of process.env.STUDIO_TWO_REVERSE
          ? ["calendar", "load"]
          : ["load", "calendar"]) {
          const data = (await read()).data;
          if (op === "load")
            Object.assign(data.projects[1].rootTasks[0], finalLoad);
          else data.calendar = finalCalendar;
          await save(data);
          await rebase();
          console.log({
            op,
            summary: await dialog.locator(".studioSummary").innerText(),
            start: await input.inputValue(),
          });
          assert.equal(await input.inputValue(), fri);
          assert.equal(await dialog.locator("[data-studio-edge]").count(), 1);
          assert.match(
            await dialog.locator(".studioSummary").innerText(),
            /A 组 · 2 项一起调整/,
          );
          assert.equal(
            await row("b").locator(".studioName").getAttribute("aria-current"),
            "true",
          );
          if (first && process.env.STUDIO_TWO_REOPEN) {
            first = false;
            await btn("退出沉浸排期").click();
            await btn("保留并退出").click();
            await dialog.waitFor({ state: "hidden" });
            await page.reload();
            await openStudio();
            await row("a").waitFor();
            if (await btn("折叠A批").isVisible()) await btn("折叠A批").click();
            await row("b").locator(".studioName").click();
            await dialog.getByLabel("只看相关连线").check();
            assert.equal(await input.inputValue(), fri);
          }
          await btn("周").click();
          await btn("全局").click();
        }
      }
      if (!placed) await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const { data, revision } = await read();
      const p = data.projects[0];
      const curve = (t) =>
        schedule(t, data.calendar).slots.map((s) => [s.day, s.load]);
      const result = [
        p.rootTasks[1],
        p.rootTasks[2],
        p.rootTasks[5],
        data.projects[1].rootTasks[0],
      ].map(curve);
      console.log(JSON.stringify({ remote, placed, revision, result }));
      assert.equal(revision, remote ? 5 : 3);
      assert.deepEqual(await order(), [..."abcedf"]);
      assert.deepEqual(result, [
        [
          [fri, 0.26],
          [sat, 0.01],
          [tue, 0.04],
        ],
        [
          [tue, 0.05],
          [wed, 0.13],
        ],
        [
          [fri, 0.23],
          [sat, 0.23],
          [tue, 0.23],
        ],
        [
          [fri, 0.51],
          [sat, 0.76],
          [tue, 0.68],
        ],
      ]);
      saved.push(p);
    },
    relative(-4),
  );
assert.deepEqual(saved[0], saved[1]);
