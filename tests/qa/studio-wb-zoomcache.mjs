import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fri = "2027-01-29",
  mon = "2027-02-01",
  tue = "2027-02-02";
await studio(
  (p, data) => {
    Object.assign(p.rootTasks[0], { owner: "p2", start: fri, days: 0.3 });
    Object.assign(p.rootTasks[1], { owner: "p0", start: mon, days: 0.8 });
    data.projects.push({
      ...p,
      id: "q",
      name: "外部",
      rootTasks: [
        { ...p.rootTasks[0], id: "ext", days: 0.76, profile: [0.4, 0.36] },
      ],
    });
  },
  async ({ row, btn, dialog, read, save, rebase, openStudio, page }) => {
    const expected = async (day, value) => {
      const low = dialog.locator('[data-studio-balance="' + day + '"]');
      await low.waitFor({ timeout: 2500 });
      const title = await low.getAttribute("title");
      console.log({ day, value, title });
      assert.ok(
        title.includes(
          day +
            (value < 0 ? " 最大缺口 " : " 最低余量 ") +
            Math.abs(value) +
            " 人日",
        ),
      );
    };
    const select = (id) => row(id).locator(".studioName").click();
    await row("c").locator(".studioRank").press("ArrowDown");
    await select("a");
    await btn("全局").click();
    await expected(fri, 0.3);
    await select("b");
    await expected(mon, 0.2);
    await select("a");
    await expected(fri, 0.3);
    const remote = (await read()).data;
    remote.people.find((p) => p.id === "p2").windows = [
      { from: tue, to: tue, rate: 0.35 },
      { from: fri, to: fri, rate: 0.72 },
    ];
    remote.calendar[mon] = false;
    await save(remote);
    await rebase();
    await select("a");
    await expected(tue, -0.01);
    await expected(fri, 0.02);
    await select("b");
    await expected(tue, 0.2);
    await select("a");
    await expected(tue, -0.01);
    await btn("撤销").click();
    await select("a");
    await expected(tue, -0.01);
    await btn("重做").click();
    await select("a");
    await expected(tue, -0.01);
    await dialog.locator('[data-studio-balance="' + tue + '"]').click();
    await dialog
      .locator('.studioBalance [title="' + tue + ' 剩余 -0.01 人日"]')
      .waitFor();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    await openStudio();
    await select("a");
    await btn("全局").click();
    await expected(tue, -0.01);
    assert.equal((await read()).revision, 4);
  },
);
