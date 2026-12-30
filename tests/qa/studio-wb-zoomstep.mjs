import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.from = "2027-01-04";
    p.to = "2027-01-13";
    Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-05" });
  },
  async ({ row, btn, dialog, read }) => {
    const original = await read();
    await row("a").locator(".studioName").click();
    await btn("日").click();
    const axis = dialog.locator("[data-axis-ruler]");
    const info = () =>
      axis.evaluate((e) => ({
        ...e.dataset,
        days: [...e.querySelectorAll("[data-studio-day]")].map(
          (d) => d.dataset.studioDay,
        ),
      }));
    const before = await info();
    await btn("缩小时间轴").click();
    const after = await info();
    console.log(JSON.stringify({ before, after }));
    assert.equal((await read()).revision, original.revision);
    assert.ok(+after.cell < +before.cell);
    if (+after.cell >= 30) assert.ok(after.days.length > before.days.length);
    else assert.ok(await dialog.locator("[data-studio-zoom]").count());
  },
  "2027-01-05",
);
