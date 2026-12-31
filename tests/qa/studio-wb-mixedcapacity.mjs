import assert from "node:assert/strict";
import { analyze } from "../../src/domain/plan.ts";
import { studio } from "./studio-wb-fixture.mjs";
for (const [load, datedFirst] of [
  [0.15, false],
  [0.4, false],
  [0.41, false],
  [0.41, true],
])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[datedFirst ? 1 : 0].days = 0.25;
      Object.assign(p.rootTasks[datedFirst ? 0 : 1], {
        start: p.from,
        days: load,
        rate: load,
      });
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
      await person.getByText(/待排项预计/).waitFor();
      const text = await person.innerText();
      console.log(load, text);
      assert.ok(await person.isEnabled());
      const pending = datedFirst ? "b" : "a",
        dated = datedFirst ? "a" : "b";
      const expected = datedFirst ? 6 : load === 0.15 ? 4 : 5;
      assert.ok(text.includes("待排项预计 1/" + expected + " 完成"));
      assert.equal(text.includes("按余量改派"), load > 0.4);
      if (load > 0.4) assert.match(text, /0\.4 \+ 0\.01 人日/);
      await person.click();
      await row(dated).locator(".studioName").click();
      const balance = await dialog
        .locator('.studioBalance [title^="2027-01-04"]')
        .getAttribute("title");
      console.log("改派后", balance);
      assert.equal(
        balance,
        "2027-01-04 剩余 " + (load === 0.15 ? 0.25 : 0) + " 人日",
      );
      await row(pending).locator(".studioName").click();
      if (datedFirst)
        assert.equal(
          await dialog.getByLabel("批次起点").inputValue(),
          "2027-01-06",
        );
      await btn("确认落位").click();
      await btn("预览更改").click();
      assert.equal((await read()).revision, before.revision);
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, before.revision + 1);
      const model = analyze(latest.data);
      assert.deepEqual(model.conflicts, []);
      assert.deepEqual(model.items.get(pending).slots, [
        { day: "2027-01-0" + expected, load: 0.25 },
      ]);
      assert.deepEqual(
        model.items.get(dated).slots,
        load > 0.4
          ? [
              { day: "2027-01-04", load: 0.4 },
              { day: "2027-01-05", load: 0.01 },
            ]
          : [{ day: "2027-01-04", load }],
      );
      for (const t of latest.data.projects[0].rootTasks.slice(0, 2)) {
        assert.equal(
          t.start,
          t.id === dated ? "2027-01-04" : "2027-01-0" + expected,
        );
        assert.equal(t.owner, "p2");
        assert.equal(t.days, t.id === dated ? load : 0.25);
      }
      assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
    },
  );
