import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const load of [0.15, 0.4, 0.41])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[0].days = 0.25;
      Object.assign(p.rootTasks[1], { start: p.from, days: load, rate: load });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[2],
            id: "ext",
            owner: "p2",
            start: p.from,
            days: 0.6,
            rate: 0.6,
          },
        ],
      });
    },
    async ({ row, dialog, read, btn }) => {
      const before = await read();
      await row("a").locator(".studioPick").click();
      await row("b")
        .locator(".studioPick")
        .click({ modifiers: ["Shift"] });
      const person = btn("分给周宁");
      await person.getByText(/预计|无法分配/).waitFor();
      const text = await person.innerText();
      console.log(load, text);
      if (load > 0.4) {
        assert.ok(await person.isDisabled());
        assert.equal((await read()).revision, before.revision);
        return;
      }
      assert.match(text, load === 0.15 ? /预计 1\/4 完成/ : /预计 1\/5 完成/);
      await person.click();
      await row("b").locator(".studioName").click();
      const balance = await dialog
        .locator('.studioBalance [title^="2027-01-04"]')
        .getAttribute("title");
      console.log("改派后", balance);
      assert.equal(
        balance,
        "2027-01-04 剩余 " + (load === 0.15 ? 0.25 : 0) + " 人日",
      );
      await row("a").locator(".studioName").click();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const [a, b] = latest.data.projects[0].rootTasks;
      assert.equal(a.start, load === 0.15 ? "2027-01-04" : "2027-01-05");
      assert.equal(b.start, "2027-01-04");
      assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
    },
  );
