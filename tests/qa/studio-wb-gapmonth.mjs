import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const errors = [];
for (const across of [false, true])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      const [a, b, , d] = p.rootTasks;
      a.predecessors = [{ id: "ext", lag: 0 }];
      Object.assign(b, { owner: "p3", start: p.from });
      data.projects.push({
        ...p,
        id: "q",
        name: "前置",
        rootTasks: [
          {
            ...d,
            id: "ext",
            owner: "p1",
            start: across ? "2027-01-29" : "2027-01-28",
          },
        ],
      });
    },
    async ({ row, btn, dialog, read, page, openStudio }) => {
      await row("a").locator(".studioPick").click();
      await row("c")
        .locator(".studioPick")
        .click({ modifiers: ["Meta"] });
      const person = btn("分给周宁");
      await person.getByText(/预计/).waitFor();
      const estimate = await person.innerText();
      await person.click();
      const inputs = [];
      for (const id of ["a", "c"]) {
        await row(id).locator(".studioName").click();
        inputs.push([
          await dialog.getByLabel("排期月份").inputValue(),
          await dialog.getByLabel("批次起点").inputValue(),
        ]);
        await btn("确认落位").click();
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const [a, , c] = (await read()).data.projects[0].rootTasks;
      const ends = [a.start, c.start];
      console.log({ across, estimate, inputs, ends });
      const last = ends.sort().at(-1).split("-").slice(1).map(Number).join("/");
      if (!estimate.includes(last + " 完成")) errors.push({ across, last });
    },
  );
assert.deepEqual(errors, []);
