import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const blank of [false, true])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[2].owner = "p2";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[3], id: "ext", owner: "p0", start: "2027-01-29" },
        ],
      });
    },
    async ({ row, btn, dialog, read }) => {
      const date = dialog.getByLabel("批次起点");
      const focus = async (id) => row(id).locator(".studioName").click();
      await focus("c");
      await date.fill(blank ? "" : "2027-01-12");
      await row("c").locator(".studioPick").click();
      await row("a")
        .locator(".studioPick")
        .click({ modifiers: ["Meta"] });
      const person = btn("分给林晓");
      await person.getByText(/预计|可先分人/).waitFor();
      await person.click();
      await focus("a");
      await date.fill("2027-01-29");
      await focus("c");
      if (blank) await date.fill("2027-01-12");
      assert.equal(await date.inputValue(), "2027-01-12");
      await btn("确认落位").click();
      await focus("a");
      const chosen = await date.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const [a, , c] = (await read()).data.projects[0].rootTasks;
      console.log({ blank, chosen, saved: a.start, other: c.start });
      if (
        chosen !== "2027-01-29" ||
        a.start !== "2027-02-01" ||
        c.start !== "2027-01-12"
      )
        failed.push(blank);
    },
  );
assert.deepEqual(failed, []);
