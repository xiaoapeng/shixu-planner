import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01";

for (const change of ["person", "task"])
  await studio(
    (p, data) => {
      p.from = fri;
      Object.assign(p.rootTasks[0], {
        owner: "",
        skills: [{ name: "验收", level: 2 }],
        days: 0.81,
      });
      data.people[2].skills = [{ name: "验收", level: 2 }];
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[1],
            id: "ext",
            owner: "p2",
            start: fri,
            days: 1.2,
            profile: [0.31, 0.89],
          },
        ],
      });
    },
    async ({
      row,
      btn,
      dialog,
      read,
      save,
      rebase,
      order,
      page,
      openStudio,
    }) => {
      await row("c").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioPick").click();
      {
        await btn("设为固定投入").click();
        await dialog.getByLabel("固定投入负责人").selectOption("p2");
        await dialog.getByLabel("固定开始日期").fill(fri);
        await dialog.getByLabel("固定结束日期").fill(mon);
        await dialog.getByLabel("每工作日投入（人日）").fill("0.11");
      }
      const data = (await read()).data;
      if (change === "person") data.people[2].skills[0].level = 1;
      else data.projects[0].rootTasks[0].skills[0].level = 3;
      data.calendar[sat] = true;
      await save(data);
      await rebase();
      const values = () =>
        Promise.all(
          [
            "固定投入负责人",
            "固定开始日期",
            "固定结束日期",
            "每工作日投入（人日）",
          ].map((name) => dialog.getByLabel(name).inputValue()),
        );
      const expected = ["p2", fri, mon, "0.11"];
      assert.deepEqual(await values(), expected);
      const form = dialog.locator(".studioForm");
      const message = await form.innerText();
      console.log(
        change,
        message.split("\n").filter((text) => text.includes("验收")),
      );
      assert.match(message, /验收/);
      assert.ok(await btn("应用固定投入").isDisabled());
      await dialog.getByLabel("每工作日投入（人日）").press("Enter");
      assert.deepEqual(await values(), expected);
      assert.equal((await read()).revision, 3);
      data.people[2].skills[0].level = 3;
      data.projects[1].rootTasks[0].profile = [0.89, 0.31];
      await save(data);
      await rebase();
      assert.deepEqual(await values(), expected);
      assert.ok(await btn("应用固定投入").isEnabled());
      assert.match(await form.innerText(), /0\.33 人日/);
      await btn("应用固定投入").click();
      assert.deepEqual(await order(), [..."abdc"]);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const after = await read();
      assert.equal(after.revision, 5);
      assert.deepEqual(after.data.projects[1], data.projects[1]);
      assert.equal(after.data.people[2].skills[0].level, 3);
      const slots = schedule(
        after.data.projects[0].rootTasks[0],
        after.data.calendar,
      ).slots;
      assert.deepEqual(slots, [
        { day: fri, load: 0.11 },
        { day: sat, load: 0.11 },
        { day: mon, load: 0.11 },
      ]);
    },
  );
