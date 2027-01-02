import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { withGroup } from "../qa/whitebox-group.mjs";

await withGroup(async ({ page, group, url, read, seed }) => {
  const mobile = process.env.WB_MOBILE === "1";
  if (process.env.WB_SIZE) {
    const [width, height] = process.env.WB_SIZE.split("x").map(Number);
    await page.setViewportSize({ width, height });
  }
  const data = sample();
  const extra = data.projects[0].features[3].tasks;
  for (let i = 0; i < 28; i++)
    extra.push({ ...extra[0], id: "more" + i, name: "车况检查 " + i });
  await seed(data);
  const revision = (await read()).revision;
  const press = (el) => (mobile ? el.tap() : el.click());
  const click = (name) =>
    press(page.getByRole("button", { name, exact: true }).first());
  await page.goto(url + "/?group=" + group + "&project=alpha");
  await click("放大时间轴");
  await click("下一段");
  await page
    .getByRole("separator", { name: "特性名称栏宽度" })
    .press("ArrowRight");
  await press(page.locator('[data-rel-row="a"] .featureName'));
  const panel = page.locator(".sheet .scroll");
  await panel.evaluate((el) => {
    el.scrollTop = 412;
  });
  // Record before navigation so a flash of the default layout can't escape
  // a check that only looks at the final DOM.
  const before = await page.evaluate(() => {
    window.capture = () => {
      const scroll = document.querySelector(".sheet .scroll:not(.tree)");
      if (!scroll) return;
      return {
        top: scroll.scrollTop,
        dates: Array.from(scroll.querySelectorAll(".timeTicks > span"), (x) =>
          x.title.slice(0, 10),
        ),
        side: scroll
          .querySelector(".scheduleDivider")
          .getAttribute("aria-valuenow"),
        fold: scroll.querySelector('[data-rel-row="a"] .featureName')
          ?.ariaExpanded,
      };
    };
    return window.capture();
  });
  assert.equal(before.fold, "false");
  assert.ok(before.top > 300 && before.dates.length > 1);
  async function roundTrip(view, back = false) {
    await click(view);
    await panel.waitFor({ state: "detached" });
    await page.evaluate(() => {
      window.sampled = [];
      function frame() {
        const value = window.capture();
        if (value) window.sampled.push(value);
        if (window.sampled.length < 6) requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
    if (back) await page.goBack();
    else await click(view.startsWith("项目") ? "时间轴" : "项目排期");
    await page.waitForFunction(() => window.sampled.length >= 6);
    for (const frame of await page.evaluate(() => window.sampled))
      assert.deepEqual(
        frame,
        before,
        view + " 返回时每一帧都应保持日期、栏宽、折叠与滚动位置",
      );
  }
  await roundTrip("项目人力");
  await roundTrip("工作日历", true);
  await roundTrip("项目复盘");
  await roundTrip("人力管理");
  await roundTrip("我的任务");
  // Visits to another project have their own filters, folds and positions.
  const switchTo = async (name) => {
    await press(page.locator(".projectName"));
    await click(name);
  };
  await switchTo("车联服务平台");
  assert.equal(await panel.evaluate((el) => el.scrollTop), 0);
  await click("月");
  await switchTo("智能座舱 2.0");
  assert.deepEqual(await page.evaluate(() => window.capture()), before);

  await click("筛选");
  await page.getByPlaceholder("名称、描述或成员").fill("车况");
  await click("完成筛选");
  await panel.evaluate((el) => {
    el.scrollTop = 255;
  });
  const filtered = await page.evaluate(() => window.capture());
  assert.equal(await page.locator('[data-rel-row="at0"]').count(), 0);
  await click("项目人力");
  await click("时间轴");
  assert.deepEqual(await page.evaluate(() => window.capture()), filtered);
  assert.match(await page.locator(".filterSummary").innerText(), /车况/);
  await click("清空");
  assert.equal(
    await page
      .locator('[data-rel-row="a"] .featureName')
      .getAttribute("aria-expanded"),
    "false",
  );
  await click("特性树");
  await panel.evaluate((el) => {
    el.scrollTop = 315;
  });
  const treeOffset = await panel.evaluate((el) => el.scrollTop);
  await click("项目复盘");
  await click("特性树");
  assert.equal(await panel.evaluate((el) => el.scrollTop), treeOffset);
  await click("时间轴");
  assert.equal((await read()).revision, revision);

  // A remote insert changes the pixel offset but not the task under the header.
  await panel.evaluate((el) => {
    el.scrollTop = 720;
  });
  const anchor = await panel.evaluate((el) => {
    const top = Math.max(
      ...Array.from(
        el.querySelectorAll(".matrixHead,.datesRow"),
        (e) => e.getBoundingClientRect().bottom,
      ),
    );
    const row = Array.from(
      el.querySelectorAll(".row.child[data-rel-row]"),
    ).find((r) => {
      const box = r.getBoundingClientRect();
      return box.top <= top + 1 && box.bottom > top + 1;
    });
    return { id: row.dataset.relRow, y: row.getBoundingClientRect().top };
  });
  await click("项目人力");
  extra.unshift({ ...extra[0], id: "inserted", name: "后台新增项" });
  await seed(data);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page
    .getByText("44 个执行项", { exact: false })
    .first()
    .waitFor({ state: "attached" });
  await click("时间轴");
  const target = page.locator('[data-rel-row="' + anchor.id + '"]');
  assert.ok(
    Math.abs((await target.boundingBox()).y - anchor.y) < 1.1,
    "更新后应跟随任务",
  );
  // Removing the visible task must not reset a long list to the beginning.
  const prior = await panel.evaluate((el) => el.scrollTop);
  await click("项目人力");
  const idx = extra.findIndex((t) => t.id === anchor.id);
  assert.ok(idx >= 0, anchor.id);
  extra.splice(idx, 1);
  await seed(data);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page
    .getByText("43 个执行项", { exact: false })
    .first()
    .waitFor({ state: "attached" });
  await page.goBack();
  await panel.waitFor();
  assert.equal(await target.count(), 0);
  assert.equal(await panel.evaluate((el) => el.scrollTop), prior);

  // Jump to a task omitted by the current search and in a collapsed group.
  await click("筛选");
  await page.getByPlaceholder("名称、描述或成员").fill("车况");
  await click("完成筛选");
  await panel.evaluate((el) => {
    el.scrollTop = 570;
  });
  await click("项目人力");
  // Scroll immediately after focus, before any delayed dialog cleanup.
  // This makes the race reproducible even on a fast machine.
  await page.evaluate(() => {
    function afterFocus(event) {
      if (!event.target.closest('[data-rel-row="at0"]')) return;
      document.removeEventListener("focusin", afterFocus);
      const viewport = event.target.closest(".scroll");
      window.jumpOffset = viewport.scrollTop;
      queueMicrotask(() => {
        viewport.scrollTop = 540;
      });
    }
    document.addEventListener("focusin", afterFocus);
  });
  await press(
    page.locator(".chips button").filter({ hasText: "账号体系设计" }).first(),
  );
  await page.locator(".timeRuler").first().waitFor();
  await page.locator('[data-rel-row="at0"] .nodeTitle.highlight').waitFor();
  assert.ok(
    await page.evaluate(() => window.jumpOffset < 200),
    "指定定位优先于旧位置",
  );
  // Leave during the highlight. A normal return must not repeat the jump.
  await click("项目复盘");
  await click("时间轴");
  assert.equal(await panel.evaluate((el) => el.scrollTop), 540);
  assert.equal((await read()).revision, revision + 2);
  console.log("时间轴返回首帧通过", mobile ? "手机" : "桌面");
});
