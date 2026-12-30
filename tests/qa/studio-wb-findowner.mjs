import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const separator of [" ", "  ", "\t", "\n"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      data.people[0].name = "林 晓";
      data.people[2].name = "林" + separator + "晓";
      Object.assign(p.rootTasks[0], {
        owner: "p0",
        start: p.from,
        days: 0.4,
        rate: 0.4,
      });
      data.projects.push({
        ...p,
        id: "q",
        name: "值守",
        rootTasks: [
          { ...p.rootTasks[0], id: "ext", owner: "p2", days: 0.6, rate: 0.6 },
        ],
      });
    },
    async ({ row, btn, dialog, read, page, openStudio }) => {
      await row("a").locator(".studioOwner").click();
      const names = dialog.locator(".studioAssignIdentity strong");
      const title = await names.nth(2).innerText();
      const input = dialog.getByLabel("搜索负责人");
      await input.fill("林 晓");
      const short = await names.allInnerTexts();
      await input.fill(title);
      const exact = await names.allInnerTexts();
      console.log({ separator, title, short, exact });
      if (short.length !== 2 || exact.length !== 1 || exact[0] !== title)
        failures.push(separator);
      await input.fill("p2");
      assert.deepEqual(await names.allInnerTexts(), [title]);
      const candidate = dialog.locator(".studioAssignRow");
      await candidate.getByText(/余 0.4 人日/).waitFor();
      await candidate.click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const after = await read();
      assert.equal(after.revision, 3);
      assert.equal(after.data.projects[0].rootTasks[0].owner, "p2");
      assert.equal(after.data.people[2].name, "林" + separator + "晓");
    },
  );
assert.deepEqual(failures, []);
