import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01";
for (const mode of ["assign", "fix", "move"])
  for (const change of ["person", "task"])
    await studio(
      (p, data) => {
        p.from = fri;
        Object.assign(p.rootTasks[0], {
          owner: mode === "move" ? "p2" : "",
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
        if (mode !== "move") await row("a").locator(".studioPick").click();
        if (mode === "fix") {
          await btn("设为固定投入").click();
          await dialog.getByLabel("固定投入负责人").selectOption("p2");
          await dialog.getByLabel("固定开始日期").fill(fri);
          await dialog.getByLabel("固定结束日期").fill(mon);
          await dialog.getByLabel("每工作日投入（人日）").fill("0.11");
          await btn("应用固定投入").click();
        } else {
          if (mode === "assign") await btn("分给周宁").click();
          await row("a").locator(".studioName").click();
          await btn("确认落位").click();
        }
        const data = (await read()).data;
        if (change === "person") data.people[2].skills[0].level = 1;
        else data.projects[0].rootTasks[0].skills[0].level = 3;
        data.calendar[sat] = true;
        await save(data);
        await rebase();
        const notice = await dialog.innerText();
        console.log({
          mode,
          change,
          reason: notice.split("\n").filter((x) => x.includes("技能")),
        });
        assert.match(notice, /第 2 步未完成.*验收/);
        assert.equal((await read()).revision, 3);
        if (await btn("重算并核对").isVisible())
          await page.keyboard.press("Escape");
        data.people[2].skills[0].level = 3;
        data.projects[1].rootTasks[0].profile = [0.89, 0.31];
        // Register before saving. An automatic poll can see V4 before focus.
        const poll = page.waitForResponse(
          async (r) =>
            r.url().endsWith("/api/plan") &&
            r.request().postDataJSON()?.op === "poll" &&
            r.ok() &&
            (await r.json()).revision === 4,
          { timeout: 12000 },
        );
        await save(data);
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await (await poll).finished();
        await btn("核对新版本").click();
        await btn("重算并核对").click();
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
          { day: sat, load: mode === "fix" ? 0.11 : 0.69 },
          { day: mon, load: mode === "fix" ? 0.11 : 0.01 },
        ]);
      },
    );
