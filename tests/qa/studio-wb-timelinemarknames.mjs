import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.name = "项目";
    p.rootTasks = p.rootTasks.slice(0, 2);
    p.marks = p.rootTasks.map(({ id }, color) => ({
      name: "上线",
      id: "m" + id,
      color,
      date: "2027-01-05",
    }));
    for (const t of p.rootTasks)
      Object.assign(t, {
        owner: "p1",
        start: "2027-01-04",
        rate: 0.5,
        milestoneId: "m" + t.id,
      });
  },
  async ({ dialog, btn, read, page }) => {
    page.setDefaultTimeout(12000);
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    const buttons = page.locator("button[data-timeline-mark]:visible");
    await buttons.first().waitFor();
    const labels = await buttons.evaluateAll((nodes) =>
      nodes.map((el) => [
        el.getAttribute("aria-label") || el.innerText,
        el.title,
      ]),
    );
    console.log(labels);
    const second = page.locator('button[data-timeline-mark="mb"]:visible');
    const write = page.waitForResponse(
      (res) =>
        res.url().endsWith("/api/plan") &&
        res.request().postDataJSON()?.op === "save",
    );
    await second.press("ArrowRight");
    assert.equal((await write).status(), 200);
    const v3 = await read();
    const p = v3.data.projects[0];
    console.log(v3.revision, p.marks);
    assert.equal(v3.revision, 3);
    assert.deepEqual(
      p.marks.map((m) => [m.id, m.date]),
      [
        ["ma", "2027-01-05"],
        ["mb", "2027-01-06"],
      ],
    );
    assert.deepEqual(
      p.rootTasks.map((t) => t.milestoneId),
      ["ma", "mb"],
    );
    assert.equal(new Set(labels.map((x) => x[0])).size, 2);
  },
);
