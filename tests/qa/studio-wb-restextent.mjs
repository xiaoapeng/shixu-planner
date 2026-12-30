import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fri = "2027-01-29",
  sat = "2027-01-30",
  sun = "2027-01-31";
const failures = [];
for (const extra of [0.59, 0.61])
  for (const before of [true, false])
    await studio(
      (p, data) => {
        p.from = fri;
        Object.assign(p.rootTasks[0], {
          owner: "p2",
          start: fri,
          rate: 0.4,
          days: 0.4,
        });
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[0],
              id: "ext",
              start: sat,
              days: extra,
              rate: extra,
            },
          ],
        });
        p.studio = {
          order: [..."abcd"],
          batches: [],
          fixed: [{ id: "a", from: fri, to: fri, rate: 0.4 }],
        };
      },
      async ({ page, row, dialog, btn, read, save, rebase, openStudio }) => {
        const change = async () => {
          const data = (await read()).data;
          data.calendar[sat] = true;
          await save(data);
        };
        await row("a").locator(".studioFixed").click();
        await dialog.getByLabel("固定结束日期").fill(sun);
        await btn("应用固定投入").click();
        await btn("预览更改").click();
        const preview = async () =>
          dialog.locator(".studioPanelBody").innerText();
        const initial = await preview();
        assert.ok(initial.includes(sun));
        const header = initial.split("\n")[0];
        console.log({ header });
        if (header.includes("0 个执行项") && !header.includes("固定"))
          failures.push(header);
        if (before) {
          await page.keyboard.press("Escape");
          await change();
          await rebase();
          await btn("预览更改").click();
          const text = await preview();
          assert.equal(text.includes("超出 0.01 人日"), extra > 0.6);
          assert.ok(text.includes(sun) && text.includes("0.8 人日"));
        }
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        if (!before) await change();
        await page.reload();
        await openStudio();
        await row("a").locator(".studioName").click();
        const latest = await read();
        const p = latest.data.projects[0];
        assert.equal(latest.revision, 4);
        assert.equal(p.studio.fixed[0].to, sun);
        assert.equal(p.rootTasks[0].days, 0.8);
        const balance = await dialog
          .locator('.studioBalance [title^="' + sat + '"]')
          .getAttribute("title");
        console.log({ before, extra, balance });
        assert.ok(balance.includes(extra > 0.6 ? "-0.01 人日" : " 0.01 人日"));
      },
    );
assert.deepEqual(failures, []);
