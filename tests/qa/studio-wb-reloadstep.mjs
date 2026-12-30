import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fails = [];
for (const mode of ["live", "park", "reload"])
  await studio(
    (p, data) => {
      Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-04" });
      Object.assign(p.rootTasks[2], { owner: "p0", start: "2027-01-06" });
      p.studio = { order: [..."abcd"], batches: [["a"], ["c"]], fixed: [] };
      data.projects.push({
        ...p,
        id: "q",
        name: "并行项目",
        studio: undefined,
        rootTasks: [
          {
            ...p.rootTasks[1],
            id: "ext",
            owner: "p0",
            start: "2027-01-07",
            days: 0.27,
            rate: 0.27,
          },
        ],
      });
    },
    async ({ btn, row, page, dialog, openStudio, read, save, rebase }) => {
      for (const key of ["ArrowRight", "ArrowLeft"])
        await row("a").locator(".studioBar").press(key);
      assert.ok(await btn("预览更改").isDisabled());
      await row("c").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill("2027-01-07");
      await btn("按余量重排").click();
      if (mode !== "live") {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        if (mode === "reload") await page.reload();
        await openStudio();
        await row("c").waitFor();
      }
      const latest = await read();
      latest.data.projects[0].rootTasks[2].start = "2027-01-11";
      await save(latest.data);
      await rebase();
      const message = (await dialog.innerText())
        .split("\n")
        .find((t) => t.includes("步未完成"));
      console.log(mode, message);
      assert.equal((await read()).revision, latest.revision + 1);
      if (!message?.includes("第 3 步未完成")) fails.push(mode);
    },
  );
assert.deepEqual(fails, []);
