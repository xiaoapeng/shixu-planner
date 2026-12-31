import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { makePan } from "./studio-pan-fixture.mjs";
const touch = !!process.env.STUDIO_PAN_TOUCH;
if (touch) process.env.WB_MOBILE = "1";
const start = "2027-01-28",
  fri = "2027-01-29",
  sat = "2027-01-30",
  sun = "2027-01-31",
  mon = "2027-02-01";
const calendar = { [fri]: false, [sat]: true };
const results = [];
for (const remote of [false, true])
  await studio(
    (p, data) => {
      const a = p.rootTasks[0];
      Object.assign(a, { start, owner: "p2", rate: 0.23, days: 0.69 });
      p.studio = {
        order: [..."abcd"],
        batches: [],
        fixed: [{ id: "a", from: start, to: mon, rate: 0.23 }],
      };
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        studio: { order: ["x"], batches: [["x"]], fixed: [] },
        rootTasks: [
          { ...a, id: "x", days: 1.95, rate: 1, profile: [0.51, 0.76, 0.68] },
        ],
      });
      p.marks = [{ id: "m", name: "交接", color: 1, date: sun }];
      if (!remote) data.calendar = calendar;
    },
    async ({
      page,
      row,
      dialog,
      btn,
      read,
      save,
      rebase,
      openStudio,
      order,
    }) => {
      await row("c").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioName").click();
      const axis = dialog.locator("[data-axis-ruler]");
      const pan = await makePan(page, axis, touch);
      const check = async () => {
        const state = await dialog.evaluate((root) => {
          const e = root.querySelector("[data-axis-ruler]");
          return {
            first: e.dataset.first,
            last: e.dataset.last,
            marks: e.querySelector(".studioMarks").innerText,
            days: [...root.querySelectorAll("[data-studio-day]")].map(
              (d) => d.dataset.studioDay,
            ),
            balance: [...root.querySelectorAll(".studioBalance [title]")]
              .map((d) => d.title)
              .filter((d) => d.includes("剩余"))
              .slice(-2),
          };
        });
        console.log({ remote, state });
        assert.equal(state.last, sun);
        assert.ok(state.marks.includes("交接"));
        assert.ok(!state.days.includes(fri));
        assert.equal(state.days.at(-1), sat);
        assert.deepEqual(state.balance, [
          start + " 剩余 0.26 人日",
          sat + " 剩余 0.01 人日",
        ]);
        return state;
      };
      await pan(1);
      assert.equal(await axis.getAttribute("data-last"), mon);
      if (remote) {
        const d = (await read()).data;
        d.calendar = calendar;
        await save(d);
        await rebase();
      }
      await pan(-1);
      const state = await check();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").locator(".studioName").click();
      assert.deepEqual(await check(), state);
      assert.deepEqual(await order(), [..."abdc"]);
      const latest = await read();
      assert.equal(latest.revision, remote ? 4 : 3);
      results.push(latest.data.projects.map((p) => [p.studio, p.rootTasks[0]]));
    },
  );
assert.deepEqual(results[0], results[1]);
