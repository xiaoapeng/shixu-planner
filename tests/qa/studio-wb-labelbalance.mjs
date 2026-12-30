import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const name of ["周宁", "未指派"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      Object.assign(data.people[2], { name });
      Object.assign(data.people[0], {
        name: name + " · 编号 p2",
        role: data.people[2].role,
      });
      if (name === "周宁") data.people[3].name = name;
      p.rootTasks[0].days = 0.8;
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            owner: "p2",
            start: p.from,
            days: 0.6,
            rate: 0.6,
          },
        ],
      });
    },
    async ({ row, dialog, read, btn, page, openStudio }) => {
      await row("a").locator(".studioPick").click();
      const picks = dialog.locator(".studioAssignRow");
      await picks
        .filter({ hasText: "余 0.4 人日" })
        .getByText(/预计/)
        .waitFor();
      const names = await picks.evaluateAll((els) =>
        els.map((el) => el.getAttribute("aria-label")),
      );
      const labels = names.filter((n) => n.includes(name + " · 编号 p2"));
      const person = picks.filter({ hasText: "余 0.4 人日" });
      await person.click();
      await btn("确认落位").click();
      await btn("预览更改").click();
      const preview = await dialog.locator(".studioPanelBody").innerText();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const a = (await read()).data.projects[0].rootTasks[0];
      assert.equal(a.owner, "p2");
      assert.equal(a.start, "2027-01-04");
      assert.equal(a.profile[0], 0.4);
      console.log({ labels, preview });
      if (new Set(names).size !== names.length) failed.push(name);
    },
  );
assert.deepEqual(failed, []);
