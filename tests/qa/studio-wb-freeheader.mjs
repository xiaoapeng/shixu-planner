import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const select of ["ac", "ca"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[0].owner = p.rootTasks[2].owner = "p2";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[3],
            id: "ext",
            owner: "p0",
            start: "2027-01-29",
            days: 0.4,
            rate: 0.4,
          },
        ],
      });
    },
    async ({ btn, row, dialog }) => {
      const field = dialog.getByLabel("批次起点");
      for (const id of "ac") {
        await row(id).locator(".studioName").click();
        await field.fill(id === "a" ? "2027-01-29" : "");
      }
      await row(select[0]).locator(".studioPick").click();
      await row(select[1])
        .locator(".studioPick")
        .click({ modifiers: ["Meta"] });
      const person = btn("分给林晓");
      await person.getByText(/可先分人/).waitFor();
      const label = await person.innerText();
      const header = await dialog
        .locator(".studioAssign p")
        .first()
        .innerText();
      console.log({ select, header, label });
      if (/余 |超出 /.test(label) && !header.includes("2027-01-29"))
        failed.push(select);
    },
  );
assert.deepEqual(failed, []);
