import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    const [a, b, c] = p.rootTasks;
    a.owner = b.owner = "p2";
    a.start = "2027-01-04";
    b.start = "2027-01-05";
    c.start = "2027-01-06";
    c.predecessors = [{ id: b.id, lag: 0 }];
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [["a", "b"]],
      fixed: [],
    };
  },
  async ({ row, dialog, btn }) => {
    const wires = dialog.locator("[data-studio-edge]");
    await row("b").locator(".studioName").click();
    await dialog.getByLabel("只看相关连线").check();
    assert.equal(await wires.count(), 1);
    await btn("折叠A批").click();
    const folded = await wires.count();
    await dialog.getByLabel("只看相关连线").uncheck();
    const all = await wires.count();
    console.log({ folded, all });
    assert.equal(all, 1);
    assert.equal(folded, 1, "选中折叠汇总行时应显示成员 B 的对外连线");
  },
);
