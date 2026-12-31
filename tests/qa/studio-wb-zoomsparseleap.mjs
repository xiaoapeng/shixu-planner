import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const dates = Array.from({ length: 6 }, (_, i) =>
  new Date(Date.UTC(2028, 1, 27 + i)).toISOString().slice(0, 10),
);
const mask = (ids) =>
  Object.fromEntries(dates.map((d, i) => [d, ids.includes(i)]));
await studio(
  (p, data) => {
    p.from = dates[0];
    p.to = dates.at(-1);
    p.rootTasks[0].owner = "p2";
    p.marks = dates.map((date, i) => ({
      id: "m" + i,
      name: "移交" + i,
      date,
      color: i % 3,
    }));
    p.phases = [0, 2, 4].map((i) => ({
      id: "s" + i,
      name: "阶段" + i,
      date: dates[i],
      color: i % 3,
    }));
    data.calendar = mask([]);
    data.projects.push({
      ...p,
      id: "q",
      name: "外部",
      marks: [],
      phases: [],
      rootTasks: [
        { ...p.rootTasks[0], id: "ext", days: 0.61, start: dates[2] },
      ],
    });
  },
  async ({ page, row, btn, dialog, read, save, rebase }) => {
    if (process.env.WB_MOBILE === "1")
      await page.setViewportSize({ width: 768, height: 780 });
    await row("c").locator(".studioRank").press("ArrowDown");
    const input = dialog.getByLabel("批次起点");
    await row("a").locator(".studioName").click();
    await input.fill("");
    let rev = 2;
    for (const [step, ids] of [
      [],
      [2],
      [1, 3],
      [0, 5],
      [2, 3, 4],
      [],
      [2],
    ].entries()) {
      if (step > 0) {
        const next = (await read()).data;
        next.calendar = mask(ids);
        await save(next);
        await rebase();
        rev++;
      }
      await btn("全局").click();

      const state = await dialog.evaluate((root) => {
        const cells = (sel) =>
          [...root.querySelectorAll(sel)].map((e) => e.getBoundingClientRect());
        const ruler = cells("[data-studio-day]"),
          balances = cells(".studioBalance div[title]"),
          phases = cells(".studioPhases > span");
        return {
          delta: ruler.map((r, i) =>
            Math.max(
              Math.abs(r.left - balances[i].left),
              Math.abs(r.right - balances[i].right),
            ),
          ),
          phaseDelta: [
            phases[0].left - ruler[0].left,
            phases.at(-1).right - ruler.at(-1).right,
          ],
          days: [...root.querySelectorAll("[data-studio-day]")].map(
            (e) => e.dataset.studioDay,
          ),
          bal: [...root.querySelectorAll(".studioBalance div[title]")].map(
            (e) => [e.title, e.innerText],
          ),
          marks: [...root.querySelectorAll(".studioMarks span[title]")].map(
            (e) => e.title,
          ),
          axis: { ...root.querySelector("[data-axis-ruler]").dataset },
        };
      });
      console.log({
        ids,
        rev,
        delta: state.delta,
        phaseDelta: state.phaseDelta,
      });
      assert.ok(
        [...state.delta, ...state.phaseDelta].every((d) => Math.abs(d) < 1),
      );
      assert.deepEqual(
        state.marks.flatMap((x) => x.split("\n")),
        dates.map((d, i) => "移交" + i + " · " + d),
      );
      const start = ids.find((i) => i >= 2);
      assert.deepEqual(
        state.bal.map(([title]) => title),
        state.days.map(
          (d) =>
            d +
            " 剩余 " +
            (!ids.length ? 0 : dates[start] === d ? 0.39 : 1) +
            " 人日",
        ),
      );
      assert.equal(await input.inputValue(), "");
      assert.deepEqual(
        state.days,
        ids.length ? ids.map((i) => dates[i]) : dates,
      );
      const seen = [];
      for (const label of await dialog.locator(".studioMarks button").all()) {
        if (process.env.WB_MOBILE === "1") await label.tap();
        else await label.click();
        const tip = dialog.locator(".studioScaleDetail");
        seen.push(
          ...((await tip.innerText({ timeout: 1500 })).match(
            /2028-\d\d-\d\d/g,
          ) || []),
        );
        await page.keyboard.press("Escape");
        await tip.waitFor({ state: "hidden" });
      }
      assert.deepEqual(seen, dates);
      assert.equal((await read()).revision, rev);
    }
    await btn("撤销").click();
    assert.ok(await btn("预览更改").isDisabled());
    await btn("重做").click();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const final = await read();
    assert.equal(final.revision, 9);
    assert.deepEqual(final.data.calendar, mask([2]));
    assert.deepEqual(final.data.projects[0].studio.order, [..."abdc"]);
    assert.equal(final.data.projects[0].rootTasks[0].start, "");
  },
  "2028-02-24",
);
