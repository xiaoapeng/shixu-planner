import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const d = (i) => "2027-01-" + String(i).padStart(2, "0");
for (const swap of ["release", false, true])
  await studio(
    (p, data) => {
      Object.assign(p.rootTasks[0], { owner: "p2", start: d(11) });
      Object.assign(p.rootTasks[2], { owner: "p0", start: d(4) });
      p.studio = { order: [..."abcd"], batches: [["a"], ["c"]], fixed: [] };
      data.projects.push({
        ...p,
        id: "q",
        name: "外项目",
        studio: undefined,
        rootTasks: [{ ...p.rootTasks[1], id: "extra", name: "借调" }],
      });
    },
    async ({ read, save, row, dialog, btn, rebase, page, openStudio }) => {
      const assign = async (name) => {
        await row("a").locator(".studioOwner").click();
        await btn("分给" + name).click();
      };
      const move = async (id, i) => {
        await row(id).locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(d(i));
        await btn(id === "a" ? "整体平移" : "按余量重排").click();
      };
      if (swap === "release") {
        await row("a").locator(".studioName").click();
        await btn("单项操作").click();
        await btn("清除本项日期与人选，保留依赖").click();
        await row("a").locator(".studioPick").click();
        await btn("分给周宁").click();
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(d(12));
        await btn("确认落位").click();
      } else {
        if (swap) await assign("林晓");
        await move("a", 12);
        if (swap) await assign("周宁");
      }
      await move("c", 8);
      await move("c", 4);
      await btn("预览更改").click();
      const panel = dialog.locator(".studioPanelBody");
      console.log("本地", swap, await panel.innerText());
      await page.keyboard.press("Escape");
      const latest = await read();
      Object.assign(latest.data.projects[1].rootTasks[0], {
        owner: "p0",
        start: d(4),
        days: swap === "release" ? 1 : 0.75,
        rate: 1,
      });
      await save(latest.data);
      const updated = await read();
      await rebase();
      if (!(await btn("预览更改").isEnabled())) {
        assert.equal((await read()).revision, updated.revision);
        return;
      }
      await btn("预览更改").click();
      console.log("重算", swap, await panel.innerText());
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("c").waitFor();
      const final = await read();
      const [a, , c] = final.data.projects[0].rootTasks;
      console.log({ swap, c });
      assert.equal(a.owner, "p2");
      assert.equal(a.start, d(12));
      assert.deepEqual(final.data.projects[1], updated.data.projects[1]);
      try {
        assert.deepEqual(c, updated.data.projects[0].rootTasks[2]);
      } catch (e) {
        console.log(e.message);
        process.exitCode = 1;
      }
    },
  );
