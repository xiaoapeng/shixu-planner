import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const dates = ["2027-01-08", "2027-01-09", "2027-01-10"];
await studio(
  (p) => {
    p.phases = [p.from, dates[1], dates[2], "2027-01-11"].map((date, i) => ({
      id: "s" + i,
      name: "阶段" + i,
      date,
      color: i,
    }));
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [["a", "b", "c"]],
      fixed: [],
    };
    for (const [i, t] of p.rootTasks.slice(0, 3).entries())
      Object.assign(t, {
        owner: "p2",
        days: 0.2,
        rate: 0.2,
        start: "2027-01-04",
        phaseDeadline: { id: "s" + i, advance: 0 },
      });
  },
  async ({ row, dialog, btn, read }) => {
    const initial = await read();
    const list = () =>
      row("a")
        .locator(".studioDeadline")
        .evaluateAll((es) => es.map((el) => [el.title, el.textContent]));
    await btn("折叠A批").click();
    const hidden = await list();
    const label = await row("a").locator(".studioName").getAttribute("title");
    await dialog.getByLabel("休息日").check();
    const visible = await list();
    console.log({ hidden, label, visible });
    assert.equal(hidden.length, 1);
    assert.equal(hidden[0][0], "阶段截止 " + dates.join("、"));
    assert.match(hidden[0][1], /1\/9 截止 *\+1/);
    assert.deepEqual(
      visible.map(([name]) => name),
      dates.map((d) => "阶段截止 " + d),
    );
    for (const d of dates) assert.ok(label.includes(d));
    assert.equal((await read()).revision, initial.revision);
  },
);
