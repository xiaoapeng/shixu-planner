import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.marks = [
      { id: "m1", name: "验收", color: 1, date: "2027-01-09" },
      { id: "m2", name: "发布", color: 2, date: "2027-01-31" },
    ];
  },
  async ({ dialog }) => {
    const markers = dialog.locator(".studioMarks span");
    const labels = await markers.allInnerTexts();
    console.log(
      "默认",
      labels,
      await markers.evaluateAll((es) => es.map((e) => e.title)),
    );
    await dialog.getByLabel("休息日").check();
    console.log("展开", await markers.allInnerTexts());
    assert.equal(await markers.count(), 2);
    assert.match(labels.join(" "), /0?1[月/.-]0?9/);
    assert.match(labels.join(" "), /0?1[月/.-]31/);
  },
);
