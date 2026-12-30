import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const from = "2027-01-29",
  mid = "2027-02-01",
  to = "2027-02-02";
for (const over of [false, true])
  await studio(
    (p, data) => {
      Object.assign(p.rootTasks[0], {
        owner: "p0",
        start: from,
        days: 1.35,
        rate: 0.45,
      });
      Object.assign(p.rootTasks[1], {
        owner: "p0",
        start: from,
        days: 1.65,
        rate: 0.55,
      });
      p.studio = {
        order: [..."abcd"],
        fixed: [{ id: "a", from, to, rate: 0.45 }],
        batches: [],
      };
      data.people[2].windows = [{ from: mid, to: mid, rate: over ? 0.99 : 1 }];
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[1],
            id: "outside",
            owner: "p2",
            days: 1.62,
            rate: 0.54,
          },
        ],
        studio: {
          order: ["outside"],
          fixed: [{ id: "outside", from, to, rate: 0.54 }],
          batches: [],
        },
        overheads: [
          {
            id: "other",
            scope: "custom",
            mode: "rate",
            owner: "p2",
            name: "外部支持",
            from,
            to,
            rate: 0.01,
          },
        ],
      });
    },
    async ({ btn, row, dialog, read, page, openStudio }) => {
      const before = await read();
      await row("a").locator(".studioOwner").click();
      const form = dialog.locator(".studioForm");
      assert.doesNotMatch(await form.innerText(), /超出/);
      await dialog.getByLabel("固定投入负责人").selectOption("p2");
      console.log(over, await form.innerText());
      assert.equal(
        (await form.innerText()).includes(mid + " 超出 0.01 人日"),
        over,
      );
      await btn("应用固定投入").click();
      await btn("预览更改").click();
      const preview = await dialog.locator(".studioPanelBody").innerText();
      console.log(preview);
      assert.equal(preview.includes(mid + " 超出 0.01 人日"), over);
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      const latest = await read();
      const expected = structuredClone(before.data);
      expected.projects[0].rootTasks[0].owner = "p2";
      assert.deepEqual(latest.data, expected);
      await btn("下月").click();
      for (const [id, value] of [
        ["a", over ? -0.01 : 0],
        ["b", 0.45],
      ]) {
        await row(id).locator(".studioName").click();
        assert.equal(
          await dialog
            .locator('.studioBalance [title^="' + mid + '"]')
            .getAttribute("title"),
          mid + " 剩余 " + value + " 人日",
        );
      }
    },
  );
