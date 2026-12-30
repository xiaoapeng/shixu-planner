import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const remove of [true, false])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.rootTasks[2].owner = "p2";
    },
    async ({ row, btn, dialog, read }) => {
      const date = dialog.getByLabel("批次起点");
      await row("c").locator(".studioName").click();
      await date.fill("");
      const pick = async (id) =>
        row(id)
          .locator(".studioPick")
          .click({ modifiers: ["Meta"] });
      await row("c").locator(".studioPick").click();
      await pick("a");
      if (remove) await pick("c");
      const person = btn("分给林晓");
      await person.getByText(/预计|可先分人/).waitFor();
      const estimate = await person.innerText();
      await person.click();
      await row("a").locator(".studioName").click();
      const first = await date.inputValue();
      assert.equal(first, "2027-01-04");
      await btn("确认落位").click();
      await row("c").locator(".studioName").click();
      const later = await date.inputValue();
      const enabled = await btn("确认落位").isEnabled();
      console.log({ remove, first, later, enabled, estimate });
      if (remove ? !later || !enabled : !!later || enabled) failed.push(remove);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const [a, , c] = (await read()).data.projects[0].rootTasks;
      assert.equal(a.start, first);
      assert.equal(c.start, "");
      assert.equal(c.owner, remove ? "p2" : "p0");
    },
  );
assert.deepEqual(failed, []);
