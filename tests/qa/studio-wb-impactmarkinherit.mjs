import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const other = process.env.STUDIO_OTHER_MARK === "1";
await studio(
  (p) => {
    const [a, b] = p.rootTasks;
    Object.assign(a, { owner: "p2", start: "2027-01-04" });
    Object.assign(b, {
      owner: "p0",
      start: "2027-01-05",
      milestoneId: "mb",
      predecessors: [{ id: "a", lag: 0 }],
    });
    p.rootTasks = [a];
    p.features = [
      {
        id: "upper",
        name: "发布",
        color: 0,
        tasks: [b],
        milestoneId: other ? "mc" : "mb",
      },
    ];
    p.marks = ["mb", "mc"].map((id, color) => ({
      id,
      name: "上线",
      date: "2027-01-05",
      color,
    }));
  },
  async ({ btn, row, page, read, dialog }) => {
    const initial = await read();
    await row("a").locator(".studioBar").press("ArrowRight");
    await btn("预览更改").click();
    await btn("确认保存").click();
    const impact = page.locator(".impact");
    await impact.waitFor();
    const lines = await impact
      .locator("p.red")
      .filter({ hasText: "上线" })
      .allInnerTexts();
    console.log(lines);
    assert.deepEqual(await read(), initial);
    await btn("保存并顺延 1 项", page).click();
    await dialog.waitFor({ state: "hidden" });
    const saved = await read(),
      p = saved.data.projects[0];
    assert.equal(saved.revision, 3);
    assert.equal(p.features[0].tasks[0].start, "2027-01-06");
    assert.equal(p.features[0].milestoneId, other ? "mc" : "mb");
    assert.equal(p.features[0].tasks[0].milestoneId, "mb");
    assert.equal(lines.length, other ? 2 : 1);
    assert.equal(new Set(lines).size, lines.length);
  },
);
