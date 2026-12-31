import assert from "node:assert/strict";
import { mock } from "node:test";
import { studio } from "./studio-wb-fixture.mjs";
const before = Date.parse("2027-01-04T23:59:40+08:00");
mock.timers.enable({ apis: ["Date"], now: before });
const same = process.env.STUDIO_RISK_SAME === "1",
  flight = process.env.STUDIO_IN_FLIGHT === "1";
try {
  await studio(
    (p) => {
      p.name = "项目";
      p.rootTasks = p.rootTasks.slice(0, 1);
    },
    async ({ btn, page, read, dialog }) => {
      await page.clock.setFixedTime(new Date(before));
      await btn("退出沉浸排期").click();
      await dialog.waitFor({ state: "hidden" });
      const orig = await read();
      const advance = async () => {
        mock.timers.setTime(before + (same ? 3000 : 23000));
        await page.clock.setFixedTime(new Date(Date.now()));
      };
      let pending;
      await page.route("**/api/plan", async (route) => {
        const data = route.request().postDataJSON();
        if (data.op === "save") {
          console.log(data.action, data.studioDay);
          if (data.revision === 2 && !pending) {
            pending = { url: route.request().url(), data };
            return route.abort("failed");
          }
        }
        return route.continue();
      });
      await btn("特性树", page).click();
      await page.locator('[data-tree-id="a"] .childName').click();
      const editor = page.locator("dialog[open]");
      await btn("自动排期", editor).click();
      await editor.getByLabel("最早开始日期").fill("2027-01-04");
      await btn(
        process.env.STUDIO_DATE_ONLY === "1"
          ? "应用日期到草稿"
          : "采用推荐人选和日期",
        editor,
      ).click();
      await btn("投入排期", editor).click();
      console.log(await editor.getByLabel("开始日期（选填）").inputValue());
      await btn("保存", editor).click();
      await page
        .getByText(/尚未确认保存|无法确认保存结果/)
        .first()
        .waitFor();
      assert.deepEqual(await read(), orig);
      await editor
        .locator('input[placeholder$="名称"]')
        .first()
        .fill("只改名字");
      const second = process.env.STUDIO_SECOND_PLAN === "1";
      if (second) {
        await btn("自动排期", editor).click();
        await editor.getByLabel("最早开始日期").fill("2027-01-06");
        const select = editor.getByRole("button", {
          name: /应用日期到草稿|应用负责人排期|采用推荐人选和日期/,
        });
        console.log(await select.allInnerTexts());
        await select.first().click();
        await btn("投入排期", editor).click();
        assert.equal(
          await editor.getByLabel("开始日期（选填）").inputValue(),
          "2027-01-06",
        );
      }
      const late = await page.request.post(pending.url, {
        data: pending.data,
        headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
      });
      assert.equal(late.status(), 200);
      const v3 = await read();
      assert.equal(v3.revision, 3);
      assert.equal(v3.data.projects[0].rootTasks[0].start, "2027-01-04");
      if (flight) await advance();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page
        .getByText(/上次修改已保存，请核对后续编辑/)
        .first()
        .waitFor();
      if (!flight) await advance();
      const save = btn("保存", editor);
      console.log(
        "ready",
        await save.isEnabled(),
        await editor.locator('input[placeholder$="名称"]').first().inputValue(),
      );
      await save.click();
      await page.waitForFunction(
        () =>
          !document.querySelector("dialog[open]") ||
          document.body.innerText.includes("日期已更新"),
        null,
        { timeout: 6000 },
      );
      console.log(
        await editor.locator("footer").allInnerTexts(),
        await page.getByText(/日期已/).allInnerTexts(),
      );
      const v4 = await read();
      console.log(v4.revision, v4.data.projects[0].rootTasks[0]);
      if (second && !same) {
        assert.deepEqual(v4, v3);
        assert.ok(await editor.isVisible());
        return;
      }
      assert.equal(v4.revision, 4);
      const expected = structuredClone(v3.data);
      expected.projects[0].rootTasks[0].name = "只改名字";
      if (second) expected.projects[0].rootTasks[0].start = "2027-01-06";
      assert.deepEqual(v4.data, expected);
    },
    "2027-01-04",
  );
} finally {
  mock.timers.reset();
}
