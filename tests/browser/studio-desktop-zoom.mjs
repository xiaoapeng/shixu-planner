import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

await studio(
  (project, data) => {
    data.calendar["2027-01-04"] = false;
    project.rootTasks[0].owner = "p2";
    Object.assign(project.rootTasks[1], {
      owner: "p2",
      start: "2027-01-12",
    });
    Object.assign(project.rootTasks[2], {
      owner: "p0",
      start: "2027-02-04",
    });
    project.studio = {
      order: [..."abcd"],
      batches: [["a"], ["b"], ["c"]],
      fixed: [],
    };
    data.projects.push({
      id: "separate",
      name: "独立项目",
      features: [],
      rootTasks: [{ ...project.rootTasks[3], id: "other" }],
      from: "2027-02-01",
      to: "2027-03-31",
      phases: [],
      marks: [],
    });
  },
  async ({ dialog, row, btn, read, page, openStudio }) => {
    const ruler = dialog.locator(".studioCalendar");
    const start = dialog.getByLabel("批次起点");
    const month = dialog.getByLabel("排期月份");
    const range = () =>
      ruler.evaluate(({ dataset }) => {
        const { first, last, cell } = dataset;
        const count = (Date.parse(last) - Date.parse(first)) / 86400000 + 1;
        return { first, last, count, cell: Number(cell) };
      });
    const reopen = async () => {
      await btn("退出沉浸排期").click();
      await dialog.waitFor({ state: "hidden" });
      await openStudio();
      await ruler.waitFor();
    };
    await row("a").locator(".studioRank").click();
    await start.fill("2027-05-06");
    await btn("全局").click();
    const full = await range();
    assert.equal(full.last, "2027-05-06");
    await row("a").locator(".studioOwner").click();
    await dialog.locator(".studioPanel").waitFor();
    const picking = await range();
    await page.keyboard.press("Escape");
    await dialog.locator(".studioPanel").waitFor({ state: "hidden" });
    assert.equal((await range()).last, full.last);
    assert.equal(await start.inputValue(), "2027-05-06");
    await row("b").locator(".studioRank").click();
    await btn("全局").click();
    assert.equal((await range()).last, "2027-03-31");
    await btn("周").click();
    const weekly = await range();
    await btn("下月").click();
    const next = await range();
    await btn("上月").click();
    const previous = await range();
    await btn("周").click();
    await btn("放大时间轴").click();
    const zoomed = await range();
    await month.fill("2027-03");
    const march = await range();
    await reopen();
    const restored = await range();
    await btn("月").click();
    await dialog.locator("[data-studio-zoom]").first().click();
    assert.equal((await range()).count, 7);
    await reopen();
    const afterDrill = await range();
    assert.equal((await read()).revision, 2);
    assert.equal(await btn("预览更改").isDisabled(), true);
    assert.equal(picking.last, full.last, "选人期间保留已对齐的全局范围");
    assert.equal(next.count, 35, "翻月沿用五周视图");
    assert.deepEqual(previous, weekly, "上月返回先前五周");
    assert.equal(march.cell, zoomed.cell, "月份输入保留手动缩放");
    assert.equal(restored.cell, zoomed.cell, "重进按手动缩放显示");
    assert.ok(afterDrill.count > 85, "临时点按下钻不覆盖主动选择的月视图");

    // With one holiday, 24 workdays fit as daily columns. The following
    // five-week period has 25. Do not silently switch to a one-week view
    // between two arrow presses on the very same task.
    await page.setViewportSize({ width: 1100, height: 900 });
    await row("b").locator(".studioRank").click();
    await btn("周").click();
    const task = row("c").locator(".studioBar");
    await task.press("ArrowRight");
    assert.equal((await range()).count, 35, "按键跨出五周视图仍保留五周");
    await page.keyboard.press("ArrowRight");
    assert.equal(await start.inputValue(), "2027-02-08");
    await btn("撤销").click();
    await btn("撤销").click();
    assert.equal(await btn("预览更改").isDisabled(), true);
    await btn("今天").click();
    const today = await range();
    assert.equal(today.count, 35);
    assert.ok(today.first <= "2026-12-30" && today.last >= "2026-12-30");
    await row("c").locator(".studioOutside").click();
    assert.equal((await range()).count, 35);
    assert.equal(await month.inputValue(), "2027-02");
    await page.reload();
    await openStudio();
    assert.equal((await range()).count, 35);
    await btn("日").click();
    await btn("下月").click();
    assert.equal((await range()).count, 7);
    await btn("上月").click();
    assert.equal((await range()).count, 7);
    await row("b").locator(".studioRank").click();
    await start.fill("2027-03-10");
    await btn("整体平移").click();
    const later = await range();
    assert.equal(later.count, 7, "手动移期不改变日视图");
    assert.ok(later.first <= "2027-03-10" && later.last >= "2027-03-10");
    await btn("撤销").click();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    const url = new URL(page.url());
    url.searchParams.set("project", "separate");
    await page.goto(url.href);
    await openStudio();
    assert.equal(
      (await range()).count,
      7,
      "同一账号换项目沿用手动选择的日视图",
    );
    assert.equal((await read()).revision, 2);
    console.log(
      "选人、改期、跨月、键盘、临时放大、刷新和切换项目的缩放保持通过",
    );
  },
);

await studio(
  (project) => {
    project.from = "2027-01-04";
    project.to = "2027-02-12";
    for (const task of project.rootTasks.slice(0, 2))
      Object.assign(task, { owner: "p0", start: project.to, days: 0.5 });
    project.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
  },
  async ({ dialog, row, btn, page, read }) => {
    const ruler = dialog.locator(".studioCalendar");
    const start = dialog.getByLabel("批次起点");
    // At desktop width a 30-working-day plan just fits at 30 px a day.
    // Extending it to 31 days should not replace six weeks with one.
    for (const selector of [".studioBar", ".studioHandle"]) {
      const target = row("a").locator(selector);
      await btn("全局").click();
      const cell = Number(await ruler.getAttribute("data-cell"));
      assert.ok(cell >= 30 && cell < 31);
      await target.focus();
      for (const day of ["2027-02-15", "2027-02-16"]) {
        await page.keyboard.press("ArrowRight");
        assert.equal(await start.inputValue(), day);
        assert.equal(await ruler.getAttribute("data-first"), "2027-01-04");
        assert.equal(await ruler.getAttribute("data-last"), day);
        assert.equal(await btn("全局").getAttribute("aria-pressed"), "true");
        assert.ok(await target.evaluate((el) => document.activeElement === el));
        assert.equal(await dialog.locator(".studioOverview").count(), 0);
      }
      // Explicitly fitting all 32 columns is a navigation action. Left
      // and right arrows must no longer move the task while in overview.
      await btn("全局").click();
      assert.equal(await dialog.locator(".studioOverview").count(), 1);
      await target.press("ArrowLeft");
      assert.equal(await start.inputValue(), "2027-02-16");
      await btn("撤销").click();
      await btn("撤销").click();
      assert.equal(await start.inputValue(), "2027-02-12");
      assert.ok(await btn("预览更改").isDisabled());
    }
    assert.equal((await read()).revision, 2);
    console.log("全局边缘可连续按方向键改期，主动缩到概览后不再改期");
  },
);

for (const [month, first, last, out, back] of [
  ["2000-01", "2000-01-01", "2000-03-31", "上月", "下月"],
  ["2099-12", "2099-10-01", "2099-12-31", "下月", "上月"],
]) {
  await studio(
    (p, data) => {
      p.from = month + "-01";
      p.to = month + "-31";
      const start = month + "-15";
      data.calendar[start] = true;
      Object.assign(p.rootTasks[0], { owner: "p2", start });
    },
    async ({ dialog, row, btn, read, page, openStudio }) => {
      const ruler = dialog.locator("[data-axis-ruler]");
      const picker = dialog.getByLabel("排期月份");
      async function check() {
        assert.equal(await picker.inputValue(), month);
        assert.ok(await btn(out).isDisabled());
        assert.equal(await ruler.getAttribute("data-first"), first);
        assert.equal(await ruler.getAttribute("data-last"), last);
      }
      await row("a").locator(".studioName").click();
      for (const scale of ["日", "周", "月"]) await btn(scale).click();
      await check();
      const forward = month === "2000-01" ? "ArrowRight" : "ArrowLeft";
      const reverse = month === "2000-01" ? "ArrowLeft" : "ArrowRight";
      await ruler.press(forward);
      assert.notEqual(await ruler.getAttribute("data-first"), first);
      await ruler.press(reverse);
      await check();
      await btn(back).click();
      assert.ok(await btn(out).isEnabled());
      assert.equal(
        await picker.inputValue(),
        month === "2000-01" ? "2000-02" : "2099-11",
      );
      await btn(out).click();
      await check();
      await page.reload();
      await openStudio();
      await check();
      assert.ok(await btn("预览更改").isDisabled());
      assert.equal((await read()).revision, 2);
    },
    month + "-01",
  );
}
console.log("三个月视图在日历两端保留目标月份、翻月边界及刷新后的范围");

await studio(
  (p) => {
    p.rootTasks[0].owner = "p2";
    for (const id of ["e", "f"])
      p.rootTasks.push({ ...p.rootTasks[3], id, name: "任务" + id });
    p.studio = { order: [..."abcdef"], batches: [], fixed: [] };
  },
  async ({ dialog, row, btn, read, page, openStudio, save, rebase, order }) => {
    const fri = "2027-01-29";
    await row("a").locator(".studioName").click();
    await dialog.getByLabel("批次起点").fill(fri);
    await btn("确认落位").click();
    await btn("退出沉浸排期").click();
    await btn("保留并退出").click();
    await dialog.waitFor({ state: "hidden" });
    // Focus E as soon as it is available. This puts the first keyboard
    // action on the board before any deferred restoration of A can run.
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        const rank = document.querySelector(
          'dialog[open] [data-studio-task="e"] .studioRank',
        );
        if (!rank) return;
        observer.disconnect();
        rank.focus();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await openStudio();
    await row("e").waitFor();
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    const active = await page.evaluate(() => [
      document.activeElement.closest("[data-studio-task]")?.dataset.studioTask,
      document.activeElement.className,
    ]);
    assert.deepEqual(active, ["e", "studioRank"]);
    await page.keyboard.press("ArrowDown");
    assert.deepEqual(await order(), [..."abcdfe"]);
    const { data } = await read();
    data.calendar[fri] = false;
    await save(data);
    await rebase();
    assert.deepEqual(await order(), [..."abcdfe"]);
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 4);
    assert.deepEqual(latest.data.projects[0].studio.order, [..."abcdfe"]);
    assert.equal(latest.data.projects[0].rootTasks[0].start, "2027-02-01");
    console.log("重开草稿后立即聚焦新行，调序在跨月重算与保存后均保留");
  },
);
