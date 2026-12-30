import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const start of ["2027-01-04", "2027-01-02"])
  await studio(
    (p) => {
      Object.assign(p.rootTasks[0], { owner: "p2", start });
      p.studio = { order: ["a", "b", "c", "d"], batches: [["a"]], fixed: [] };
    },
    async ({ row, btn, dialog, read, page }) => {
      const initial = await read();
      for (const target of ["2027-01-05", "2027-01-04"]) {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(target);
        await btn("整体平移").click();
      }
      if (await btn("预览更改").isDisabled()) {
        assert.equal((await read()).revision, initial.revision);
        return;
      }
      await btn("预览更改").click();
      const text = await dialog.locator(".studioPanelBody").innerText();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const saved = latest.data.projects[0].rootTasks[0].start;
      console.log({ start, saved, text, revision: latest.revision });
      await btn("排期工具", page).click();
      await btn("查看历史版本", page).click();
      const changes = await page.locator(".versionDiff").innerText();
      console.log(changes);
      assert.notEqual(start, saved);
      assert.ok(changes.includes(start) && changes.includes(saved));
      assert.ok(
        text.includes(start) && text.includes(saved),
        "预览应列明开工锚点变化",
      );
    },
  );
