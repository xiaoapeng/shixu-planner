import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
for (const mode of ["lock", "freeze", "rename", "calendar"])
  await studio(
    (p) => {
      Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-04" });
      p.studio = { order: ["a", "b", "c", "d"], fixed: [], batches: [["a"]] };
    },
    async ({ row, page, read, save, btn, dialog }) => {
      const before = await read();
      await row("a").locator(".studioBar").press("ArrowRight");
      await btn("预览更改").click();
      let writerCount = 0,
        remote;
      await page.route("**/api/plan", async (route) => {
        if (
          route.request().postDataJSON().op === "save" &&
          ++writerCount === 1
        ) {
          const data = structuredClone(before.data);
          const p = data.projects[0];
          if (mode === "lock") p.rootTasks[0].locked = true;
          if (mode === "freeze") p.freezeUntil = "2027-01-05";
          if (mode === "calendar") data.calendar["2027-01-05"] = false;
          if (mode === "rename") p.name += "新版本";
          await save(data);
          remote = await read();
        }
        return route.continue();
      });
      const reply = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON()?.op === "save",
      );
      await btn("确认保存").click();
      const response = await reply;
      assert.equal(response.status(), 409);
      await btn("核对新版本").click();
      await btn("重算并核对").click();
      const actual = await read();
      assert.equal(writerCount, 1);
      assert.equal(actual.revision, before.revision + 1);
      assert.deepEqual(actual.data, remote.data);
      if (mode === "lock" || mode === "freeze") {
        const why = await dialog.locator(".studioPanelBody").innerText();
        assert.match(why, mode === "lock" ? /锁定/ : /冻结/);
        assert.equal(await btn("预览更改").isEnabled(), false);
      } else {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const final = await read();
        assert.equal(final.revision, remote.revision + 1);
        assert.deepEqual(final.data.calendar, remote.data.calendar);
        assert.equal(final.data.projects[0].name, remote.data.projects[0].name);
        assert.equal(
          final.data.projects[0].rootTasks[0].start,
          mode === "calendar" ? "2027-01-06" : "2027-01-05",
        );
      }
      console.log(mode, response.status(), "首次冲突后自动写入 0 次");
    },
  );
