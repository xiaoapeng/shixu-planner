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
        start: p.from,
        owner: "p0",
        days: 0.4,
        rate: 0.4,
      });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[0], id: "ext", owner: "p2", days: 0.6, rate: 0.6 },
        ],
      });
    },
    async ({ row, dialog, btn, read, page, openStudio }) => {
      const people = (await read()).data.people;
      await row("a").locator(".studioOwner").click();
      const names = dialog.locator(".studioAssignIdentity strong");
      const text = await names.allInnerTexts();
      const p2 = dialog.locator(".studioAssignRow").nth(2);
      await p2.getByText("保留原排期").waitFor();
      assert.match(await p2.innerText(), /余 0.4 人日/);
      await p2.click();
      await btn("预览更改").click();
      const preview = await dialog.locator(".studioPanelBody").innerText();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").locator(".studioName").click();
      const latest = await read();
      assert.deepEqual(latest.data.people, people);
      assert.equal(latest.data.projects[0].rootTasks[0].owner, "p2");
      assert.equal(
        await dialog
          .locator('.studioBalance [title^="2027-01-04"]')
          .getAttribute("title"),
        "2027-01-04 剩余 0 人日",
      );
      console.log({ separator, names: [text[0], text[2]], preview });
      if (
        text[0] === text[2] ||
        !preview.includes("p0") ||
        !preview.includes("p2")
      )
        failures.push(separator);
    },
  );
assert.deepEqual(failures, []);
