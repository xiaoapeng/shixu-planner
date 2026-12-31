import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const remote = process.env.STUDIO_PAUSE_CALENDAR === "1";
for (const rest of [true, false])
  for (const grab of ["2027-01-29", "2027-01-30"]) {
    await studio(
      (p, data) => {
        p.from = "2027-01-26";
        p.to = "2027-02-05";
        data.calendar = { "2027-01-30": true, "2027-02-01": false };
        Object.assign(p.rootTasks[0], {
          owner: "p2",
          start: "2027-01-27",
          days: 0.5,
          profile: [0, 0.12, 0, 0.23, 0.15],
        });
        Object.assign(p.rootTasks[1], {
          owner: "p2",
          start: "2027-01-29",
          days: 0.5,
          profile: [0.15, 0.35],
        });
        p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
      },
      async ({ page, row, btn, dialog, read, save, rebase, openStudio }) => {
        const mobile = process.env.WB_MOBILE === "1";
        if (mobile) await page.setViewportSize({ width: 844, height: 390 });
        const original = await read();
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("休息日").setChecked(rest);
        await btn("全局").click();
        const bar = row("a").locator(".studioBar");
        await bar.hover();
        const box = await bar.boundingBox();
        const x = async (date) => {
          const r = await dialog
            .locator('[data-studio-day="' + date + '"]')
            .boundingBox();
          return r.x + r.width / 2;
        };
        const start = await x(grab),
          end = await x(grab === "2027-01-29" ? "2027-01-30" : "2027-02-02");
        const y = box.y + box.height / 2;
        assert.ok(start > box.x && start < box.x + box.width);
        await page.mouse.move(start, y);
        await page.mouse.down();
        await page.mouse.move(end, y, { steps: 5 });
        await page.mouse.up();
        if (remote) {
          const data = structuredClone(original.data);
          data.calendar["2027-01-30"] = false;
          await save(data);
          await rebase();
          assert.deepEqual(
            await dialog
              .locator(".studioPanel.rebase [role=alert]")
              .allInnerTexts(),
            [],
          );
          assert.equal((await read()).revision, 3);
        }
        await btn("撤销").click();
        assert.ok(await btn("预览更改").isDisabled());
        await btn("重做").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const latest = await read();
        const expected = original.data.projects[0];
        expected.rootTasks[0].start = "2027-01-28";
        expected.rootTasks[1].start = remote ? "2027-02-02" : "2027-01-30";
        console.log({
          rest,
          grab,
          starts: latest.data.projects[0].rootTasks
            .slice(0, 2)
            .map((t) => t.start),
        });
        assert.deepEqual(latest.data.projects[0], expected);
        assert.equal(latest.revision, remote ? 4 : 3);
        assert.equal(latest.data.calendar["2027-01-30"], !remote);
      },
    );
  }
