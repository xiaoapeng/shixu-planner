import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const dated of [false, true])
  await studio(
    (p) => {
      if (dated) p.rootTasks[1].start = "2027-01-25";
    },
    async ({ row, dialog, btn, read }) => {
      await row("a").locator(".studioPick").click();
      await row("b")
        .locator(".studioPick")
        .click({ modifiers: ["Shift"] });
      const owner = btn("分给周宁");
      await owner.getByText(/预计.*完成/).waitFor();
      const estimate = await owner.innerText();
      const context = await dialog.locator(".studioAssign").innerText();
      console.log(dated, context.slice(0, 180), estimate);
      await owner.click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const p = (await read()).data.projects[0];
      assert.equal(p.rootTasks[1].start, dated ? "2027-01-25" : "");
      assert.equal(p.rootTasks[0].start, "");
      if (dated)
        assert.match(context, /未排期项|无日期项|待排项|预计.*1[/.月]25/);
    },
  );
