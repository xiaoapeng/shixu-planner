import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const conflict of [false, true])
  await studio(
    (p) => {
      const [a, b, c, d] = p.rootTasks;
      a.start = c.start = "2027-01-04";
      b.start = "2027-01-05";
      d.start = conflict ? a.start : b.start;
      b.predecessors = [{ id: "a", lag: 0 }];
      d.predecessors = [{ id: "c", lag: 0 }];
    },
    async ({ row, dialog, btn }) => {
      const titles = () =>
        dialog.locator("[data-studio-edge] title").allTextContents();
      await row("a").locator(".studioName").click();
      assert.equal((await titles()).length, 2);
      const filter = dialog.getByLabel("只看相关连线");
      await filter.check();
      const focused = await titles();
      const label = await filter.evaluate((e) => e.closest("label").innerText);
      await row("c").locator(".studioName").click();
      const related = await titles();
      console.log({ conflict, label, focused, related });
      assert.equal(related.length, 1);
      if (conflict) assert.ok(await btn("1 项需核对").isVisible());
      results.push({ focused, label });
    },
  );
for (const { focused, label } of results)
  assert.ok(focused.length === 1 || /风险|冲突|异常/.test(label));
