import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const issues = [];
for (const kind of ["changes", "fixed", "pick"])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.rootTasks[0].owner = "p2";
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["a"], ["b"]], fixed: [] };
    },
    async ({ row, btn, dialog, page, order, read, save }) => {
      page.setDefaultTimeout(7000);
      const where = () =>
        page.evaluate(() => {
          const a = document.activeElement;
          return [
            a.tagName,
            a.getAttribute("aria-label") || a.innerText?.slice(0, 20),
            !!a.closest(".planningStudio"),
          ];
        });
      await row("c").locator(".studioRank").press("ArrowDown");
      if (kind === "fixed") {
        await row("b").locator(".studioName").click();
        await btn("单项操作").click();
        await btn("将本项设为固定投入").click();
        await dialog.getByLabel("每工作日投入（人日）").fill("0.23");
      } else if (kind === "pick") {
        await row("d").locator(".studioPick").click();
        await dialog.getByLabel("搜索负责人").fill("林");
      } else await btn("预览更改").press("Enter");
      console.log(kind, await where(), await order());
      const data = (await read()).data;
      data.calendar["2027-01-30"] = true;
      await save(data);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await btn("核对新版本").waitFor();
      await page.waitForTimeout(120);
      const after = await where();
      console.log("after", after, await order());
      if (process.env.STUDIO_PANEL_UNDO) {
        await page.keyboard.press("ControlOrMeta+z");
        await page.waitForTimeout(120);
        console.log("undo", await where(), await order());
      }
      await page.keyboard.press("Tab");
      console.log("tab", await where(), "version", (await read()).revision);
      if (!after[2]) issues.push(kind);
    },
  );
assert.deepEqual(issues, []);
