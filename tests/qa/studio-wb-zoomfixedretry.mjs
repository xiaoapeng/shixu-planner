import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const both = !!process.env.STUDIO_RETRY_BOTH;
const invalid = !!process.env.STUDIO_RETRY_INVALID;
for (const prior of [true, false])
  await studio(
    (p) => {
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
    },
    async ({ page, dialog, btn, row, read, save, rebase }) => {
      if (prior) await row("c").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioPick").click();
      await btn("分给林晓").click();
      await row("b").locator(".studioName").click();
      await btn("单项操作").click();
      await btn("将本项设为固定投入").click();
      const fields = [
        "固定投入负责人",
        "固定开始日期",
        "固定结束日期",
        "每工作日投入（人日）",
      ].map((k) => dialog.getByLabel(k));
      const expected = [
        "p2",
        "2027-01-29",
        "2027-02-03",
        invalid ? "0.237" : "0.23",
      ];
      await fields[0].selectOption(expected[0]);
      for (let i = 1; i < 4; i++) await fields[i].fill(expected[i]);
      const next = (await read()).data,
        p = next.projects[0];
      p.rootTasks[0].owner = "p1";
      p.studio.batches.unshift(["a"]);
      await save(next);
      await rebase();
      const panel = dialog.locator(".studioPanel");
      assert.match(await panel.innerText(), /无法完整重算/);
      await page.keyboard.press("Escape");
      assert.ok(await btn("预览更改").isDisabled());
      await btn("撤销").click();
      assert.equal((await read()).revision, 3);
      assert.ok(await btn("预览更改").isDisabled());
      const second = (await read()).data;
      second.calendar["2027-01-30"] = true;
      if (both) second.projects[0].rootTasks[1].owner = "p1";
      const poll = page.waitForResponse(
        async (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON().op === "poll" &&
          r.request().postDataJSON().revision === 3 &&
          (await r.json()).revision === 4,
      );
      await save(second);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await (await poll).finished();
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await btn("核对新版本").click();
      if (process.env.STUDIO_RETRY_HOLD) {
        await btn("重算并核对").focus();
        await page.keyboard.down("Enter");
        await btn("重算并核对").waitFor({ state: "hidden", timeout: 4000 });
        const focus = await page.evaluate(
          () =>
            document.activeElement.ariaLabel || document.activeElement.tagName,
        );
        await page.setViewportSize({ width: 844, height: 390 });
        await page.keyboard.down("Enter");
        await page.keyboard.up("Enter");
        await page.setViewportSize({ width: 390, height: 844 });
        console.log(
          JSON.stringify({
            prior,
            both,
            invalid,
            focus,
            form: await fields[0].isVisible(),
          }),
        );
        assert.equal((await read()).revision, 4);
      } else await btn("重算并核对").click();
      if (both) {
        assert.ok(!(await fields[0].isVisible()));
        assert.match(await dialog.innerText(), /未套用原固定投入/);
        assert.equal((await read()).revision, 4);
        return;
      }
      assert.deepEqual(
        await Promise.all(fields.map((f) => f.inputValue())),
        expected,
      );
      if (invalid) {
        assert.ok(await btn("应用固定投入").isDisabled());
        await fields[3].fill("0.23");
      }
      assert.match(
        await dialog.locator(".studioForm").innerText(),
        /5 个工作日 × 0.23 = 1.15 人日/,
      );
      await btn("应用固定投入").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read(),
        project = latest.data.projects[0];
      assert.equal(latest.revision, 5);
      assert.equal(project.rootTasks[0].owner, "p1");
      assert.equal(project.rootTasks[1].owner, "p2");
      assert.equal(project.rootTasks[1].days, 1.15);
      assert.deepEqual(project.studio.order, [...(prior ? "abdc" : "abcd")]);
      console.log({ prior, order: project.studio.order });
    },
  );
