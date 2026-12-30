import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const sequence of ["ca", "ac"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[2].owner = "p2";
      p.rootTasks[0].owner = "p2";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[3], id: "ext", owner: "p0", start: "2027-01-29" },
        ],
      });
    },
    async ({ row, btn, dialog, page, read, openStudio }) => {
      await row("c").locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await input.fill("2027-01-29");
      await row("a").locator(".studioName").click();
      await input.fill("2027-01-13");
      await row("c").locator(".studioPick").click();
      await row("a")
        .locator(".studioPick")
        .click({ modifiers: ["Meta"] });
      const owner = btn("分给林晓");
      await owner.getByText(/预计/).waitFor();
      const estimate = await owner.innerText();
      await owner.click();
      const inputs = [];
      for (const id of sequence) {
        await row(id).locator(".studioName").click();
        inputs.push(await input.inputValue());
        await btn("确认落位").click();
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const [a, , c] = (await read()).data.projects[0].rootTasks;
      const dates = [a.start, c.start];
      console.log({ sequence, estimate, inputs, dates });
      const end = dates.sort().at(-1).split("-").slice(1).map(Number).join("/");
      if (
        (sequence === "ac" && !estimate.includes(end + " 完成")) ||
        a.start !== "2027-01-13" ||
        c.start !== "2027-02-01"
      )
        failures.push(sequence);
    },
  );
assert.deepEqual(failures, []);
