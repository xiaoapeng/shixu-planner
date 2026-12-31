import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { sample } from "../../src/domain/sample.ts";
import { schedule } from "../../src/domain/plan.ts";
import { withGroup } from "../qa/whitebox-group.mjs";

// Keep the real cross-project occupancy of the demo group. In particular
// 周宁 is overloaded, and the only alternative with a free original window
// is on page two. Each scenario gets a fresh database and browser.
async function demo(check) {
  const now = Date.parse("2026-12-31T04:00:00Z");
  mock.timers.enable({ apis: ["Date"], now });
  try {
    await withGroup(async ({ page, url, group, seed, read }) => {
      const plan = sample();
      await seed(plan);
      const { revision } = await read();
      await page.clock.setFixedTime(new Date(now));
      await page.goto(url + "/?group=" + group + "&project=alpha");
      const dialog = page.getByRole("dialog", {
        name: "沉浸排期",
        exact: true,
      });
      const btn = (name) => dialog.getByRole("button", { name, exact: true });
      if (process.env.WB_MOBILE === "1") {
        await page.locator('button[aria-label="排期工具"]:visible').tap();
      }
      await page.getByRole("button", { name: "沉浸排期", exact: true }).click();
      const row = (id) => dialog.locator('[data-studio-task="' + id + '"]');
      await row("at1").waitFor();
      const preview = dialog.locator(".studioPanel.changes");
      const start = dialog.getByLabel("批次起点", { exact: true });
      const shot = async (label) => {
        if (process.env.STUDIO_SHOTS) {
          await page.screenshot({
            path:
              "work/uxstudio-" +
              process.env.STUDIO_SHOTS +
              "-" +
              label +
              ".png",
          });
        }
      };
      await check({
        row,
        preview,
        start,
        btn,
        dialog,
        page,
        read,
        revision,
        shot,
      });
    });
  } finally {
    mock.timers.reset();
  }
}

test("换人首屏列出可保留原排期的其他成员，筛选沿用搜索且不改派", async () => {
  await demo(async ({ row, page, dialog, btn, read, revision, shot }) => {
    await row("at1").locator(".studioOwner").click();
    const pick = dialog.locator(".studioPanel.pick");
    await btn("分给林晓").getByText("按余量改派").waitFor();
    await shot("candidates");
    const keep = btn("可保期 1 人");
    await keep.waitFor({ timeout: 1800 });
    assert.equal(await btn("分给苏晴").count(), 0);
    await keep.press("Enter");
    assert.equal(await pick.locator(".studioAssignRow").count(), 1);
    assert.match(
      await btn("分给苏晴").innerText(),
      /测试工程师[\s\S]*保留原排期/,
    );
    await shot("filtered");
    // A brief return to the unfiltered list during a month switch is
    // actionable, even if the filter finishes before the next assertion.
    const watch = await pick.evaluateHandle((panel) => {
      const unexpected = new Set();
      const observer = new MutationObserver(() => {
        for (const row of panel.querySelectorAll(".studioAssignRow")) {
          const name = row.getAttribute("aria-label");
          if (name !== "分给苏晴") unexpected.add(name);
        }
      });
      observer.observe(panel, {
        attributes: true,
        childList: true,
        subtree: true,
      });
      return () => {
        observer.disconnect();
        return [...unexpected];
      };
    });
    await btn("上月").press("Enter");
    await keep.waitFor();
    await btn("分给苏晴").waitFor();
    assert.equal(await keep.getAttribute("aria-pressed"), "true");
    assert.deepEqual(await watch.evaluate((stop) => stop()), []);
    await watch.dispose();
    const search = pick.getByRole("searchbox");
    await search.fill("林晓");
    await pick.getByText(/未找到/).waitFor();
    await search.press("Escape");
    await btn("分给苏晴").waitFor();
    await page.keyboard.press("Escape");
    assert.ok(await btn("预览更改").isDisabled());
    assert.equal((await read()).revision, revision);
  });
});
for (const apply of [false, true]) {
  test(
    "换人后修改起点，" + (apply ? "应用改期后核对" : "只保存改派"),
    async () => {
      await demo(
        async ({
          row,
          preview,
          start,
          btn,
          dialog,
          page,
          read,
          revision,
          shot,
        }) => {
          await row("at1").locator(".studioOwner").click();
          await dialog.getByRole("searchbox").fill("苏晴");
          await btn("分给苏晴").click();
          await start.fill("2027-01-12");
          await btn("预览更改").click();
          const defaultPlan = "2027-01-06 – 2027-01-11";
          const movedPlan = "2027-01-12 – 2027-01-15";
          await shot("pending");
          assert.ok((await preview.innerText()).includes(defaultPlan));
          assert.match(
            await preview.innerText(),
            /2027-01-12.*未应用|未应用.*2027-01-12/,
          );
          assert.equal(await btn("确认保存").count(), 0);
          await page.keyboard.press("Escape");
          assert.equal(await start.inputValue(), "2027-01-12");
          await btn("预览更改").click();
          if (apply) {
            await btn("应用改期后预览").click();
            await preview.getByText(movedPlan, { exact: false }).waitFor();
            assert.ok(
              await preview.evaluate((el) =>
                el.contains(document.activeElement),
              ),
            );
            assert.equal((await read()).revision, revision);
            await page.keyboard.press("Escape");
            await btn("撤销").click();
            assert.equal(await start.inputValue(), "2027-01-06");
            await btn("重做").click();
            await btn("预览更改").click();
          }
          assert.equal((await read()).revision, revision);
          await btn(apply ? "确认保存" : "只保存改派").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          const saved = await read();
          assert.equal(saved.revision, revision + 1);
          const task = saved.data.projects[0].features[0].tasks[1];
          assert.equal(task.owner, "p5");
          const result = schedule(task, saved.data.calendar);
          assert.equal(
            result.start + " – " + result.end,
            apply ? movedPlan : defaultPlan,
          );
        },
      );
    },
  );
}
test("延至项目结束后，新增风险紧邻任务，原有冲突可展开核对", async () => {
  await demo(
    async ({ row, preview, start, btn, dialog, read, revision, shot }) => {
      await row("dt0").locator(".studioName").click();
      await start.fill("2027-02-02");
      await btn("整体平移").click();
      await btn("预览更改").click();
      await shot("risk");
      const diff = preview
        .locator(".studioDiff")
        .filter({ hasText: "车控接口定义" });
      assert.match(
        await diff.innerText(),
        /预计 2027-02-04 交付，超出项目结束日 2027-01-29/,
      );
      const unchanged = preview
        .locator("details")
        .filter({ hasText: "登录与鉴权" });
      assert.ok(!(await unchanged.evaluate((el) => el.open)));
      await unchanged.locator("summary").click();
      assert.match(await unchanged.innerText(), /周宁.*2027-01-11.*超出/);
      assert.equal((await read()).revision, revision);
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const saved = await read();
      assert.equal(saved.revision, revision + 1);
      assert.equal(
        saved.data.projects[0].features[3].tasks[0].start,
        "2027-02-02",
      );
    },
  );
});

test("待应用的改期抵消原修改时，反馈已恢复原排期且不能写空版本", async () => {
  await demo(async ({ row, preview, start, btn, read, revision }) => {
    await row("dt0").locator(".studioName").click();
    await start.fill("2027-02-02");
    await btn("整体平移").click();
    await start.fill("2027-01-13");
    await btn("预览更改").click();
    await btn("应用改期后预览").click();
    assert.match(await preview.innerText(), /已恢复原排期/);
    assert.ok(
      await preview.evaluate((el) => el.contains(document.activeElement)),
    );
    assert.equal(await btn("确认保存").count(), 0);
    assert.equal((await read()).revision, revision);
  });
});
