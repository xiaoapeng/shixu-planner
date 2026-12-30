import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const d = (n) => "2027-01-" + String(n).padStart(2, "0"),
  failed = [];
for (const holiday of [7, 0, 14])
  await studio(
    (p, data) => {
      for (const [i, n] of [8, 11, 8].entries())
        Object.assign(p.rootTasks[i], {
          owner: "p2",
          start: d(n),
          days: 0.4,
          rate: 0.4,
        });
      p.studio = {
        order: [..."abcd"],
        batches: [["a", "b"], ["c"]],
        fixed: [],
      };
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        studio: undefined,
        rootTasks: [
          { ...p.rootTasks[0], id: "ext", start: d(12), days: 0.2, rate: 0.2 },
        ],
      });
    },
    async ({ row, btn, read, save, rebase, dialog, page, openStudio }) => {
      const focus = (id) => row(id).locator(".studioName").click();
      const shift = async (id, n) => {
        await focus(id);
        await dialog.getByLabel("批次起点").fill(d(n));
        await btn("整体平移").click();
      };
      await shift("a", 12);
      await btn("管理批次").click();
      await btn("全部拆为单项").click();
      await focus("c");
      await btn("管理批次").click();
      await dialog.getByRole("button", { name: /与相邻的 .* 批合并/ }).click();
      await shift("c", 6);
      await btn("预览更改").click();
      const local = await dialog.locator(".studioPanelBody").innerText();
      console.log({ holiday, local });
      await page.keyboard.press("Escape");
      const data = (await read()).data;
      data.projects[1].name += "改名";
      if (holiday) data.calendar[d(holiday)] = false;
      await save(data);
      await rebase();
      if (!(await btn("预览更改").isEnabled())) {
        assert.equal(holiday, 7);
        assert.equal((await read()).revision, 3);
        return;
      }
      await btn("预览更改").click();
      const after = await dialog.locator(".studioPanelBody").innerText();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const latest = await read();
      const starts = latest.data.projects[0].rootTasks
        .slice(0, 3)
        .map((t) => t.start);
      console.log({ holiday, after, starts });
      assert.deepEqual(latest.data.projects[1], data.projects[1]);
      if (starts[1] !== d(11)) failed.push(holiday);
    },
  );
assert.deepEqual(failed, []);
