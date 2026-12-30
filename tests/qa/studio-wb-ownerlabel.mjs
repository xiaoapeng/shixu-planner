import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const name of ["未指派", "周宁"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      data.people[2].name = name;
      Object.assign(p.rootTasks[0], { start: p.from, days: 0.4, rate: 0.4 });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[0], id: "ext", owner: "p2", days: 0.6, rate: 0.6 },
        ],
      });
    },
    async ({ row, btn, dialog, read, page, openStudio }) => {
      await row("a").locator(".studioPick").click();
      const person = dialog.getByRole("button", {
        name: new RegExp("^分给" + name),
      });
      await person.getByText("保留原排期").waitFor();
      assert.match(await person.innerText(), /余 0.4 人日/);
      await person.click();
      await btn("预览更改").click();
      const preview = await dialog.locator(".studioPanelBody").innerText();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").locator(".studioName").click();
      const a = (await read()).data.projects[0].rootTasks[0];
      const balance = await dialog
        .locator('.studioBalance [title^="2027-01-04"]')
        .getAttribute("title");
      console.log({ name, preview, owner: a.owner, balance });
      assert.equal(a.owner, "p2");
      assert.equal(a.start, "2027-01-04");
      assert.equal(balance, "2027-01-04 剩余 0 人日");
      if (!preview.includes("2027-01-04") || !preview.includes("现 · "))
        failures.push(name);
    },
  );
assert.deepEqual(failures, []);
