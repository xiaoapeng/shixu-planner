import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const last = "2099-12-31";
for (const shortage of [false, true])
  await studio(
    (p, data) => {
      p.from = "2099-12-01";
      p.to = last;
      data.calendar = { [last]: true };
      Object.assign(p.rootTasks[0], {
        owner: "p2",
        days: shortage ? 0.02 : 0.01,
      });
      data.projects.push({
        ...p,
        id: "q",
        name: "跨项目",
        rootTasks: [
          {
            ...p.rootTasks[1],
            id: "external",
            owner: "p2",
            start: last,
            days: 0.99,
            rate: 0.99,
          },
        ],
        studio: {
          order: ["external"],
          fixed: [{ id: "external", from: last, to: last, rate: 0.99 }],
          batches: [],
        },
      });
    },
    async ({ page, btn, row, dialog, read, openStudio }) => {
      const original = await read();
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill(last);
      const submit = btn("确认落位");
      if (await submit.isEnabled()) await submit.click();
      const text = (await dialog.innerText())
        .split("\n")
        .filter((x) =>
          /日期|范围|工作日|上限|无法|余量|人日|期限|成功|可用/.test(x),
        );
      console.log({ shortage, text });
      assert.equal(await btn("预览更改").isEnabled(), !shortage);
      if (shortage) {
        assert.deepEqual(await read(), original);
        return;
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").locator(".studioName").click();
      const latest = await read();
      assert.deepEqual(latest.data.projects[1], original.data.projects[1]);
      assert.equal(latest.data.projects[0].rootTasks[0].start, last);
      assert.equal(
        await dialog
          .locator('.studioBalance [title^="2099-12-31"]')
          .getAttribute("title"),
        last + " 剩余 0 人日",
      );
    },
  );
