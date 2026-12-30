import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
import { schedule } from "../../src/domain/plan.ts";
const fri = "2027-01-29",
  mon = "2027-02-01",
  tue = "2027-02-02";
for (const query of [false, true])
  for (const refresh of [false, true])
    await studio(
      (p, data) => {
        p.from = fri;
        Object.assign(p.rootTasks[0], { days: 0.5 });
        data.people[2].name = data.people[7].name;
        data.projects.push({
          ...p,
          id: "q",
          name: "外项",
          rootTasks: [
            {
              ...p.rootTasks[1],
              id: "ext",
              owner: "p7",
              start: fri,
              days: 0.89,
              profile: [0.62, 0.27],
            },
          ],
        });
      },
      async ({ dialog, btn, row, read, save, rebase, page, openStudio }) => {
        await row("a").locator(".studioPick").click();
        const search = dialog.getByLabel("搜索负责人");
        const early = btn("分给方晨 · 编号 p2");
        const late = btn("分给方晨 · 编号 p7");
        await early.getByText(/预计 1\/29 完成/).waitFor();
        assert.match(await early.innerText(), /余 1 人日/);
        await btn("下一页成员").click();
        await late.getByText(/预计 2\/1 完成/).waitFor();
        await search.fill("p7");
        await search.press("Escape");
        await early.getByText(/预计 1\/29 完成/).waitFor();
        if (query) await search.fill("方晨");
        else await btn("下一页成员").click();
        await late.getByText(/预计 2\/1 完成/).waitFor();
        assert.match(await late.innerText(), /余 0.38 人日/);
        await late.click();
        await btn("确认落位").click();
        if (refresh) {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await page.reload();
          await openStudio();
          await row("a").waitFor();
        }
        const data = (await read()).data;
        data.people[7].windows = [
          { from: fri, to: fri, rate: 0.7 },
          { from: mon, to: mon, rate: 0.31 },
        ];
        await save(data);
        await rebase();
        await btn("预览更改").click();
        const preview = await dialog.locator(".studioPanelBody").innerText();
        assert.match(preview, /方晨 · 编号 p7.*2027-02-02/);
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const latest = await read();
        assert.deepEqual(latest.data.projects[1], data.projects[1]);
        const a = latest.data.projects[0].rootTasks[0];
        assert.equal(a.owner, "p7");
        const timeline = schedule(a, {}).timeline;
        console.log({ query, refresh, timeline });
        assert.deepEqual(timeline, [
          { day: fri, load: 0.08 },
          { day: mon, load: 0.04 },
          { day: tue, load: 0.38 },
        ]);
      },
    );
