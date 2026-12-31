import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    const [a, b, c] = p.rootTasks;
    Object.assign(a, { owner: "p2", start: "2027-01-04" });
    Object.assign(b, {
      owner: "p0",
      start: "2027-01-05",
      milestoneId: "mb",
      predecessors: [{ id: "a", lag: 0 }],
    });
    Object.assign(c, {
      owner: "p1",
      start: "2027-01-05",
      milestoneId: "mc",
      predecessors: [{ id: "a", lag: 0 }],
    });
    p.marks = [b, c].map((t, color) => ({
      id: t.milestoneId,
      name: "上线",
      date: "2027-01-05",
      color,
    }));
  },
  async ({ btn, row, page, read }) => {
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
    await btn("保存并顺延 2 项", page).click();
    await impact.waitFor({ state: "hidden" });
    await page
      .getByRole("dialog", { name: "沉浸排期", exact: true })
      .waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 3);
    const p = latest.data.projects[0];
    assert.deepEqual(p.marks, initial.data.projects[0].marks);
    assert.deepEqual(
      p.rootTasks.slice(1, 3).map((t) => [t.milestoneId, t.start]),
      [
        ["mb", "2027-01-06"],
        ["mc", "2027-01-06"],
      ],
    );
    assert.equal(new Set(lines).size, 2);
  },
);
