import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const same of [false, true, "expanded"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      const expanded = same === "expanded";
      if (expanded) {
        p.rootTasks[0].name = p.rootTasks[2].name = "验收";
        for (const id of ["e", "f", "g"])
          p.rootTasks.push({ ...p.rootTasks[1], id, name: "任务" + id });
      }
      for (const t of p.rootTasks)
        Object.assign(t, {
          owner: "p2",
          start: p.from,
          rate: expanded ? 0.1 : 0.2,
          days: expanded ? 0.1 : 0.2,
        });
      p.studio = {
        order: p.rootTasks.map((t) => t.id),
        batches: [["a", "b"]],
        fixed: [],
      };
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        studio: undefined,
        rootTasks: [{ ...p.rootTasks[0], id: "ext" }],
      });
    },
    async ({ row, btn, page, dialog, read }) => {
      const initial = await read();
      for (const id of ["a", "b"]) {
        await row(id).locator(".studioName").click();
        await btn("管理批次").click();
        await btn("移出批次，保留人选和日期").click();
      }
      await row("b").locator(".studioPick").click();
      await row(same === "expanded" ? "g" : same ? "c" : "d")
        .locator(".studioPick")
        .click({ modifiers: ["Shift"] });
      await btn("分给周宁").click();
      await btn("预览更改").click();
      const preview = await dialog.locator(".studioPanelBody").innerText();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, 3);
      const expected = initial.data;
      expected.projects[0].studio.batches = [
        same === "expanded"
          ? [..."bcdefg"]
          : same
            ? ["b", "c"]
            : ["b", "c", "d"],
      ];
      assert.deepEqual(latest.data, expected);
      await btn("排期工具", page).click();
      await btn("查看历史版本", page).click();
      const entry = page
        .locator(".versionDiff article")
        .filter({ has: page.locator("b").filter({ hasText: "任务b" }) });
      await entry.waitFor();
      const history = await entry.innerText();
      console.log({ same, preview, history });
      assert.ok(history.includes("批次"));
      if (same === "expanded") {
        assert.match(history, /移出批次.*编号 a/);
        assert.match(history, /加入批次.*编号 c/);
        assert.ok(!history.includes("任务g"));
        await btn("展开全部成员变化", entry).click();
        assert.match(await entry.innerText(), /任务g/);
        await btn("收起成员变化", entry).click();
        assert.equal(await entry.innerText(), history);
      } else {
        assert.match(history, /移出批次.*任务a/);
        assert.match(history, /加入批次.*任务c/);
        assert.equal(history.includes("任务d"), !same);
      }
    },
  );
