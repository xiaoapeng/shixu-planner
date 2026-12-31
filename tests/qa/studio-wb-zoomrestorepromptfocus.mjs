import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fail = [];
const commit = process.env.STUDIO_PROMPT_COMMIT === "1";
for (const timing of ["before", "after", "newer"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
      data.projects.push({
        ...p,
        studio: undefined,
        name: "其他",
        id: "q",
        rootTasks: [{ ...p.rootTasks[2], id: "ext" }],
      });
    },
    async ({ page, row, btn, dialog, read, save, order }) => {
      page.setDefaultTimeout(8000);
      const where = () =>
        page.evaluate(() => {
          let a = document.activeElement;
          return [
            a.tagName,
            a.ariaLabel || a.innerText.slice(0, 15),
            a.closest("dialog")?.className,
          ];
        });
      const refresh = () =>
        page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await row("c").locator(".studioRank").press("ArrowDown");
      await row("b").locator(".studioName").click();
      await btn("单项操作").click();
      await btn("将本项设为固定投入").click();
      const rate = dialog.getByLabel("每工作日投入（人日）");
      const from = "2027-01-29",
        to = "2027-02-03";
      if (commit) {
        await dialog.getByLabel("固定开始日期").fill(from);
        await dialog.getByLabel("固定结束日期").fill(to);
      }
      await rate.fill("0.23");
      const orig = (await read()).data,
        reduced = structuredClone(orig);
      reduced.projects.shift();
      await save(reduced);
      await refresh();
      await page.getByText(/项目已更改，请返回时间轴/).waitFor();
      await page.keyboard.press("Escape");
      const stay = page
        .getByRole("alertdialog")
        .getByRole("button", { name: "继续编辑" });
      await stay.waitFor();
      if (timing === "before") await stay.press("Enter");
      await save(orig, { restoreDeleted: true });
      if (timing === "newer") {
        orig.calendar["2027-01-30"] = true;
        await save(orig);
      }
      await refresh();
      await page.locator(".planningStudio .studioView").waitFor();
      await page.waitForTimeout(150);
      const behind = await where();
      if (timing !== "before") {
        if (process.env.STUDIO_PROMPT_ESC) await page.keyboard.press("Escape");
        else await stay.press("Enter");
      }
      await page.waitForTimeout(150);
      const after = await where();
      const value = (await rate.isVisible())
        ? await rate.inputValue()
        : undefined;
      await page.keyboard.press("Tab");
      const tab = await where();
      console.log(
        JSON.stringify({
          timing,
          behind,
          after,
          tab,
          value,
          order: await order(),
        }),
      );
      if (after[2] !== "planningStudio") fail.push(timing);
      if (timing !== "newer") {
        assert.equal(value, "0.23");
        assert.deepEqual(await order(), [..."abdc"]);
      }
      const newer = timing === "newer";
      assert.equal((await read()).revision, newer ? 5 : 4);
      if (commit) {
        if (newer) {
          await btn("核对新版本").click();
          await btn("重算并核对").click();
        }
        assert.equal(await rate.inputValue(), "0.23");
        await btn("应用固定投入").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const { data, revision } = await read();
        const [project, other] = data.projects;
        const b = project.rootTasks.find((t) => t.id === "b");
        console.log({
          timing,
          revision,
          days: b.days,
          order: project.studio.order,
        });
        assert.equal(revision, newer ? 6 : 5);
        assert.deepEqual(project.studio.order, [..."abdc"]);
        assert.deepEqual(project.studio.fixed, [
          { id: "b", from, to, rate: 0.23 },
        ]);
        assert.equal(b.days, newer ? 1.15 : 0.92);
        assert.equal(b.owner, "p0");
        assert.deepEqual(other, orig.projects[1]);
        assert.deepEqual(data.calendar, orig.calendar);
      }
    },
  );
assert.deepEqual(fail, []);
