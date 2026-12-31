import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const lower = process.env.STUDIO_KEY_LOWER === "1";
const edge = lower ? "2000-01-01" : "2099-12-31";
const inside = lower ? "2000-01-03" : "2099-12-29";
const rest = lower ? "2000-01-02" : "2099-12-30";
for (const control of [".studioHandle", ".studioBar"])
  for (const scheduled of [false, true])
    await studio(
      (p, data) => {
        p.from = lower ? edge : "2099-12-01";
        p.to = lower ? "2000-01-31" : edge;
        data.calendar = {
          [inside]: true,
          [rest]: false,
          [edge]: true,
        };
        Object.assign(p.rootTasks[0], {
          owner: "p2",
          days: 0.35,
          start: scheduled ? edge : "",
        });
        p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
        data.projects.push({
          ...p,
          id: "ext",
          name: "外部",
          studio: {
            order: ["reserve"],
            batches: [],
            fixed: [{ id: "reserve", from: edge, to: edge, rate: 0.65 }],
          },
          rootTasks: [
            {
              ...p.rootTasks[0],
              id: "reserve",
              start: edge,
              days: 0.65,
              rate: 0.65,
            },
          ],
        });
      },
      async ({ row, dialog, page, read, btn, openStudio }) => {
        const field = dialog.getByLabel("批次起点");
        const before = await read();
        await row("c").locator(".studioRank").press("ArrowDown");
        const choose = () => row("a").locator(".studioName").click();
        await choose();
        if (!scheduled) await field.fill(edge);
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await choose();
        assert.equal(await field.inputValue(), edge);
        const target = row("a").locator(control);
        await target.focus();
        await page.keyboard.press(lower ? "ArrowLeft" : "ArrowRight");
        const error = await dialog
          .locator("[role=status] > span[title]")
          .innerText();
        const focus = await target.evaluate(
          (b) => b === document.activeElement,
        );
        const rejected = await field.inputValue();
        console.log({ control, scheduled, error, focus, rejected });
        assert.equal(rejected, edge);
        assert.match(error, /有效|超出|范围|不能/);
        assert.ok(focus);
        await page.keyboard.press(lower ? "ArrowRight" : "ArrowLeft");
        assert.equal(await field.inputValue(), inside);
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const latest = await read();
        assert.equal(latest.revision, 3);
        assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
        assert.equal(latest.data.projects[0].rootTasks[0].start, inside);
        assert.deepEqual(latest.data.projects[0].studio.order, [..."abdc"]);
      },
      lower ? edge : "2099-12-25",
    );
