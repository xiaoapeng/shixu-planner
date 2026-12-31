import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const touch = process.env.WB_MOBILE === "1";
const day = "2027-01-29";
for (const mode of ["direct", "replay", "curve"]) {
  await studio(
    (p, data) => {
      const b = p.rootTasks[1];
      Object.assign(b, {
        owner: "p2",
        start: day,
        days: 1,
        rate: 1,
        profile: [0.15, 0.65, 0.2],
      });
      data.projects.push({
        ...p,
        id: "other",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[2],
            id: "ext",
            owner: "p2",
            start: "2027-02-01",
            days: 0.13,
            rate: 0.13,
          },
        ],
      });
    },
    async ({ row, dialog, btn, read, save, rebase, page, openStudio }) => {
      const change = async (value) => {
        if (touch) {
          await row("b").locator(".studioRank").tap();
          await btn("单项操作").tap();
        } else await row("b").locator(".studioName").press("Shift+F10");
        await dialog
          .getByRole(touch ? "button" : "menuitem", { name: /改工作量/ })
          .click();
        await dialog
          .getByRole("spinbutton", { name: /工作量（人日）/ })
          .fill(value);
        await btn("应用").click();
      };
      await change("0.15");
      await change("1");
      await btn("撤销").click();
      await btn("重做").click();
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await dialog.getByText(/已恢复本标签页的试排草稿/).waitFor();
      const remote = (await read()).data;
      if (mode !== "direct") {
        remote.projects[1].rootTasks[0].days = 0.12;
        if (mode === "curve")
          remote.projects[0].rootTasks[1].profile = [0.15, 0.6, 0.25];
        await save(remote);
        await rebase();
        if (mode === "curve") {
          await dialog
            .locator(".studioPanel.rebase [role=alert]")
            .filter({ hasText: /第 1 步未完成。原工作量、人选或排期已变化/ })
            .waitFor();
          const current = await read();
          assert.equal(current.revision, 3);
          assert.deepEqual(current.data, remote);
          console.log({ mode, blocked: true });
          return;
        }
      }
      await btn("预览更改").click();
      const preview = await dialog.locator(".studioDiff").innerText();
      console.log({ mode, preview });
      assert.match(preview, /每日投入已调整 · 0\.15 \+ 0\.85 人日/);
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { data, revision } = await read();
      assert.equal(revision, mode === "direct" ? 3 : 4);
      assert.deepEqual(data.projects[1], remote.projects[1]);
      const t = data.projects[0].rootTasks[1];
      const loads = schedule(t, data.calendar).slots.map((s) => [
        s.day,
        s.load,
      ]);
      console.log({ mode, loads });
      assert.deepEqual(loads, [
        [day, 0.15],
        ["2027-02-01", 0.85],
      ]);
    },
  );
}
