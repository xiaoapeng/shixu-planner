import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { md, schedule } from "../../src/domain/plan.ts";
const failures = [];
for (const action of ["focus", "rename", "stay", "typed", "first", "other"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[0].owner = "p2";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            owner: "p0",
            start: p.from,
            days: 0.35,
            rate: 0.35,
          },
        ],
      });
    },
    async ({ row, btn, dialog, read, save, rebase, page, openStudio }) => {
      const focus = (id) => row(id).locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      if (action !== "first") await focus(action === "other" ? "b" : "a");
      if (action === "typed") await field.fill("2027-01-11");
      await btn("下月").click();
      await row("a").locator(".studioPick").click();
      const person = btn("分给林晓");
      await person.getByText(/预计|可先分人/).waitFor();
      const label = await person.innerText();
      await person.click();
      const initial = await field.inputValue();
      if (action === "rename") {
        const data = (await read()).data;
        data.projects[1].name += "改名";
        await save(data);
        await rebase();
        await focus("a");
      } else if (action !== "stay") {
        await focus("b");
        await focus("a");
      }
      const proposed = await field.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const [a] = (await read()).data.projects[0].rootTasks;
      const end = schedule(a, {}).end;
      console.log({ action, label, initial, proposed, saved: a.start, end });
      assert.equal(a.owner, "p0");
      if (!label.includes("预计 " + md(end) + " 完成") || initial !== proposed)
        failures.push(action);
    },
  );
assert.deepEqual(failures, []);
