import assert from "node:assert/strict";
import { schedule, md } from "../../src/domain/plan.ts";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const jump of [true, false])
  for (const order of ["ac", "ca"])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[2].start = "2027-01-20";
        p.rootTasks[3].predecessors = [{ id: "ext", lag: 0 }];
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[0],
              id: "ext",
              owner: "p2",
              start: jump ? "2027-01-29" : "2027-01-14",
            },
            {
              ...p.rootTasks[0],
              id: "ext2",
              owner: "p0",
              start: p.from,
              days: 0.35,
              rate: 0.35,
            },
          ],
        });
      },
      async ({ row, btn, dialog, read, page, openStudio }) => {
        const focus = (id) => row(id).locator(".studioName").click();
        const pick = (id, modifiers = []) =>
          row(id).locator(".studioPick").click({ modifiers });
        const field = dialog.getByLabel("批次起点");
        await pick("a");
        await pick("b", ["Shift"]);
        await pick("d", ["Meta"]);
        await btn("分给周宁").click();
        await focus("a");
        await btn("管理批次").click();
        await btn("移出批次，保留人选和日期").click();
        await focus("d");
        await btn("确认落位").click();
        await focus("a");
        const initial = await field.inputValue();
        await pick(order[0]);
        await pick(order[1], ["Meta"]);
        const person = btn("分给林晓");
        await person.getByText(/预计|可先分人/).waitFor();
        const label = await person.innerText();
        await person.click();
        await focus("a");
        const proposed = await field.inputValue();
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const [a, , c] = (await read()).data.projects[0].rootTasks;
        console.log({
          jump,
          order,
          initial,
          label,
          proposed,
          saved: a.start,
          profile: a.profile,
        });
        assert.equal(c.start, "2027-01-20");
        assert.equal(a.owner, "p0");
        assert.equal(c.owner, "p0");
        assert.equal(a.start, proposed);
        const end = schedule(a, {}).end;
        if (
          !label.includes("预计 " + md(end) + " 完成") ||
          !label.includes(
            a.start === "2027-01-04" ? "余 0.65 人日" : "余 1 人日",
          )
        )
          failures.push({ order, jump });
      },
    );
assert.deepEqual(failures, []);
