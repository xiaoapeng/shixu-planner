import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const pair = process.env.STUDIO_SINGLE_SOURCE !== "1";
const both = process.env.STUDIO_SINGLE_TARGET !== "1";
await studio(
  (p) => {
    const [a, b, c, d] = p.rootTasks;
    Object.assign(a, { owner: "p2", start: "2027-01-04", name: "开发" });
    for (const t of [b, c])
      Object.assign(t, {
        owner: "p0",
        name: "验收",
        start: "2027-01-05",
        days: 0.5,
        rate: 0.5,
      });
    b.predecessors = [{ id: "a", lag: 0 }];
    if (both) c.predecessors = [{ id: "a", lag: 0 }];
    if (pair) {
      Object.assign(a, { days: 0.5, rate: 0.5 });
      Object.assign(d, { ...a, id: "d" });
    }
    p.rootTasks = pair ? [a, d, b, c] : [a, b, c];
  },
  async ({ btn, row, page, read, dialog }) => {
    page.setDefaultTimeout(12000);
    const initial = await read();
    await row("a").locator(".studioBar").press("ArrowRight");
    await btn("预览更改").click();
    await btn("确认保存").click();
    const impact = page.locator(".impact");
    await impact.waitFor();
    const guide = impact.locator(".riskGuide");
    await guide.locator("summary").click();
    const lines = await guide.locator("p").allInnerTexts();
    console.log(lines);
    const summary = await impact.locator(".impactSummary").innerText();
    const cause = await impact.locator(".impactCause").first().innerText();
    console.log({ summary, cause });
    const labels = await impact.locator(".impactTitle strong").allInnerTexts();
    console.log({
      labels,
      impact: await impact.locator(".impactStep").allInnerTexts(),
    });
    assert.deepEqual(await read(), initial);
    await btn("保存并顺延 " + (both ? 2 : 1) + " 项", page).click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    const dates = latest.data.projects[0].rootTasks.map((t) => [t.id, t.start]);
    console.log(dates);
    assert.equal(latest.revision, 3);
    assert.deepEqual(dates, [
      ["a", "2027-01-05"],
      ...(pair ? [["d", "2027-01-04"]] : []),
      ["b", "2027-01-06"],
      ["c", both ? "2027-01-06" : "2027-01-05"],
    ]);
    assert.equal(labels.length, both ? 2 : 1);
    if (pair) assert.ok(summary.includes("a") && cause.includes("a"));
    assert.ok(labels[0].includes("b"));
    if (both) assert.ok(labels[1].includes("c"));
    assert.equal(lines.length, both ? 2 : 1);
    assert.equal(new Set(lines).size, lines.length);
    if (pair) assert.ok(lines.every((line) => line.includes("a")));
    assert.ok(lines.some((line) => line.includes("b")));
    if (both) assert.ok(lines.some((line) => line.includes("c")));
  },
);
