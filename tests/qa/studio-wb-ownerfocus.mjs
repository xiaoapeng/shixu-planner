import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
await studio(
  (p, data) => {
    p.from = "2027-01-04";
    p.rootTasks[2].owner = "p2";
    p.studio = { order: [..."abcd"], batches: [["c"]], fixed: [] };
    data.projects.push({
      ...p,
      id: "q",
      name: "外部",
      studio: undefined,
      rootTasks: [
        { ...p.rootTasks[2], id: "ext", start: p.from, rate: 0.5, days: 0.5 },
      ],
    });
  },
  async ({ btn, dialog, page, row, read }) => {
    const initial = await read();
    for (const via of ["Escape", "button"])
      for (const [id, entry] of [
        ["a", "studioOwner"],
        ["a", "studioPick"],
        ["c", "studioOwner"],
      ]) {
        const trigger = row(id).locator("." + entry);
        await trigger.press("Enter");
        const search = dialog.getByLabel("搜索负责人");
        await search.fill("周宁");
        await search.press("Escape");
        assert.equal(await search.inputValue(), "");
        if (via === "Escape") await page.keyboard.press("Escape");
        else await btn("关闭操作面板").press("Enter");
        await search.waitFor({ state: "hidden" });
        const current = await page.evaluate(() => [
          document.activeElement.closest("[data-studio-task]")?.dataset
            .studioTask,
          document.activeElement.className,
        ]);
        console.log({ via, id, entry, current });
        if (current[0] !== id || !current[1].includes(entry))
          failed.push([via, id, entry]);
        assert.equal((await read()).revision, initial.revision);
      }
  },
);
assert.deepEqual(failed, []);
