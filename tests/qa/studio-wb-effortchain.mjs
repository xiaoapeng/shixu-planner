import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

const fri = "2027-12-31",
  sat = "2028-01-01",
  mon = "2028-01-03",
  tue = "2028-01-04";
const results = [];

const long = process.env.STUDIO_CHAIN_LONG === "1";
const paths = long ? ["abc", "acb", "bac", "bca", "cab", "cba"] : ["ab", "ba"];
const last = long ? "d" : "c";
for (const path of paths)
  await studio(
    (p, data) => {
      p.from = "2027-12-27";
      p.to = "2028-02-29";
      data.calendar = { [sat]: true, [mon]: false };
      Object.assign(p.rootTasks[0], {
        owner: "p2",
        start: fri,
      });
      Object.assign(p.rootTasks[1], { owner: "p1", start: tue });
      if (long)
        Object.assign(p.rootTasks[2], { owner: "p1", start: "2028-01-05" });
      const c = p.rootTasks[long ? 3 : 2];
      c.owner = "p0";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[1],
            id: "ext",
            owner: c.owner,
            start: fri,
            days: 1.2,
            profile: [0.23, 0.43, 0.54],
          },
        ],
      });
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ row, dialog, btn, save, rebase, read }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const change = async (days) => {
        await choose("a");
        await btn("单项操作").click();
        await btn("改工作量").click();
        await dialog
          .getByRole("spinbutton", { name: /工作量（人日）/ })
          .fill(String(days));
        await btn("应用").click();
      };
      await change(2);
      for (const edge of path) {
        const pair = { a: "ab", b: "bc", c: "cd" }[edge];
        await btn("连依赖").click();
        await choose(pair[0]);
        await choose(pair[1]);
        if (await btn("结束连线").isVisible()) await btn("结束连线").click();
      }
      await choose(last);
      await dialog.getByLabel("批次起点").fill(fri);
      await btn("确认落位").click();
      const prior = await row(last).locator(".studioBar").getAttribute("title");
      await change(3);
      const latest = (await read()).data;
      latest.projects[0].rootTasks[0].days = 3;
      await save(latest);
      await rebase();
      const alert = await dialog
        .locator(".studioPanel.rebase [role=alert]")
        .allInnerTexts();
      console.log({ path, prior, alert });
      const current = await read();
      assert.equal(current.revision, 3);
      assert.deepEqual(current.data, latest);
      assert.match(prior, long ? /2028-01-06/ : /2028-01-05/);
      results.push(/第 1 步未完成.*工作量/.test(alert.join(" ")));
    },
    "2027-12-27",
  );
assert.deepEqual(
  results,
  paths.map(() => true),
);
