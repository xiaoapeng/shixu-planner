import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const extend of [false, "dated", true, "empty"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      if (extend === "dated") p.rootTasks[1].start = "2027-01-22";
      p.rootTasks[0].owner = "p2";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[2], id: "ext", owner: "p0", start: "2027-01-29" },
        ],
      });
    },
    async ({ row, btn, dialog, read }) => {
      await row("a").locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await input.fill(extend === "empty" ? "" : "2027-01-29");
      await row("a").locator(".studioPick").click();
      if (extend)
        await row("b")
          .locator(".studioPick")
          .click({ modifiers: ["Shift"] });
      const person = btn("分给林晓");
      await person.getByText(/预计|可先分人/).waitFor();
      const estimate = await person.innerText();
      const text = await dialog.locator(".studioAssign").innerText();
      await person.click();
      const actual = await input.inputValue();
      if (extend === "empty") {
        const enabled = await btn("确认落位").isEnabled();
        console.log({ extend, estimate, actual, enabled });
        if (actual !== "" || enabled) failed.push(extend);
        return;
      }
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const starts = (await read()).data.projects[0].rootTasks
        .slice(0, 2)
        .map((t) => t.start);
      console.log({
        extend,
        estimate,
        context: text.slice(0, 42),
        actual,
        starts,
      });
      if (actual !== "2027-01-29" || starts[0] !== "2027-02-01")
        failed.push(extend);
    },
  );
assert.deepEqual(failed, []);
