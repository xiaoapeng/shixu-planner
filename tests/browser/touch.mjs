import assert from "node:assert/strict";

// Send real touch sequences to the isolated Chromium test page. Include both
// contacts on each move so we exercise capture, browser scrolling and clicks.
export async function touchTimeline(page, read) {
  const session = await page.context().newCDPSession(page);
  const touch = (type, ...points) =>
    session.send("Input.dispatchTouchEvent", {
      type: "touch" + type,
      touchPoints: points.map(([x, y], i) => ({ x, y, id: i + 1 })),
    });
  const pause = (n = 100) => page.waitForTimeout(n);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const date = () => page.getByLabel("定位日期").inputValue();
  const bar = page.locator(".child .bar").first();
  const center = async (el) => {
    const b = await el.boundingBox();
    return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)];
  };
  let revision = (await read()).revision;
  const unchanged = async () => {
    await pause();
    assert.equal((await read()).revision, revision, "浏览手势不得保存排期");
    assert.equal(
      await page.locator("dialog[open]").count(),
      0,
      "手势不得误开弹窗",
    );
  };
  const start = await date();
  let [x, y] = await center(bar);
  await touch("Start", [x, y]);
  await touch("Move", [x - 25, y]);
  await touch("Move", [x - 65, y]);
  await touch("End");
  const tapNow = async (name) => {
    const [cx, cy] = await center(button(name));
    await page.touchscreen.tap(cx, cy);
  };
  // No intervening reload or second tap to mask a lost first click.
  await tapNow("特性树");
  await page.locator(".tree").waitFor({ timeout: 2000 });
  await tapNow("时间轴");
  await page.locator(".timeRuler").waitFor({ timeout: 2000 });
  const shifted = await date();
  assert.notEqual(shifted, start, "特性上横滑也要平移");
  const swipe = async () => {
    const [cx, cy] = await center(page.locator(".timeRuler"));
    await touch("Start", [cx, cy]);
    await touch("Move", [cx - 45, cy]);
    await touch("End");
  };
  await swipe();
  await tapNow("全局");
  assert.equal(await button("全局").getAttribute("class"), "on");
  await swipe();
  await tapNow("项目人力");
  await page.locator(".resourceReport").waitFor({ timeout: 2000 });
  await tapNow("时间轴");
  await page.locator(".timeRuler").waitFor({ timeout: 2000 });
  await swipe();
  await tapNow("人力管理");
  assert.equal(await button("人力管理").getAttribute("aria-current"), "page");
  await tapNow("项目排期");
  await page.locator(".timeRuler").waitFor({ timeout: 2000 });
  await unchanged();
  await page.reload();
  await bar.waitFor();
  await pause();
  assert.equal(await button("全局").getAttribute("class"), "on");
  const pinch = async (el, expand = true, dialog = false) => {
    const [cx, cy] = await center(el);
    const radii = expand ? [26, 40, 59, 80] : [80, 59, 40, 26];
    for (const r of radii) {
      await touch(
        r === radii[0] ? "Start" : "Move",
        [cx - r, cy],
        [cx + r, cy],
      );
      await pause(30);
    }
    await touch("End");
    if (!dialog) await unchanged();
  };
  const ticks = page.locator(".timeTicks > span");
  const columns = () =>
    ticks.evaluateAll((ts) =>
      ts.reduce((n, t) => n + Number(t.style.flexGrow), 0),
    );
  const count = await columns();
  await pinch(page.locator(".timeRuler"));
  assert.ok((await columns()) < count, "双指张开放大时间轴");
  await pinch(page.locator(".timeRuler"), false);
  assert.ok((await columns()) > 3, "双指捏合缩小时间轴");
  const reloadForDrag = async () => {
    const zoomed = await columns();
    await page.reload();
    await bar.waitFor();
    await pause();
    assert.equal(await columns(), zoomed, "刷新保留手动缩放");
    // The drag distances below exercise the original day scale.
    await tapNow("日");
    await pause();
    [x, y] = await center(bar);
  };
  await reloadForDrag();
  const hold = async () => {
    await touch("Start", [x, y]);
    await pause(550);
    await page
      .getByText(/已选中.*拖动/)
      .first()
      .waitFor({ timeout: 1500 });
  };
  await hold();
  await touch("End");
  await unchanged();
  await hold();
  await touch("Move", [x + 44, y]);
  await touch("Move", [x + 44, y - 72]);
  await touch("End");
  await unchanged();
  await reloadForDrag();
  await hold();
  await touch("Move", [x + 44, y]);
  await touch("Cancel");
  await unchanged();
  await hold();
  await touch("Move", [x + 45, y]);
  await touch("Start", [x + 45, y], [x - 35, y]);
  await touch("Move", [x + 60, y], [x - 55, y]);
  await touch("End");
  await unchanged();
  await reloadForDrag();
  await hold();
  await touch("Move", [x + 44, y]);
  await pause();
  await touch("End");
  await pause(400);
  const after = await read();
  assert.equal(after.revision, revision + 1, "长按后拖动只保存一次");
  assert.equal(after.data.projects[0].features[0].tasks[0].start, "2027-01-05");
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await button("撤销").tap();
  await pause(400);
  assert.equal(
    (await read()).data.projects[0].features[0].tasks[0].start,
    "2027-01-04",
  );
  await bar.tap();
  await page.locator("dialog[open]").waitFor();
  const chart = page.locator(".wavePlot");
  await chart.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await pause();
  const points = page.locator(".waveControl");
  const initial = await points.count();
  await pinch(chart, true, true);
  await pause();
  assert.ok((await points.count()) < initial, "投入图双指缩放");
  assert.equal(await button("撤销调整").count(), 0, "缩放不能修改投入草稿");
  const [px, py] = await center(points.first());
  await touch("Start", [px, py]);
  await pause(560);
  await touch("Move", [px, py + 24]);
  await touch("End");
  await button("撤销调整").waitFor();
  await button("撤销调整").tap();
  await button("取消").tap();
  revision = (await read()).revision;
  await button("人力管理").tap();
  const plot = page.locator(".loadPlot").first();
  const before = await columns();
  await pinch(plot);
  assert.ok((await columns()) < before, "人力波形图双指缩放");
  await button("热力").tap();
  const [lx, ly] = await center(plot);
  const loadStart = page.getByLabel("人力开始日期");
  const earlier = await loadStart.inputValue();
  await touch("Start", [lx, ly]);
  await touch("Move", [lx - 85, ly]);
  await touch("End");
  assert.notEqual(await loadStart.inputValue(), earlier, "人力热力图横滑");
  await tapNow("项目排期");
  await page.locator(".timeRuler").waitFor({ timeout: 2000 });
  await unchanged();
  await session.detach();
  console.log("touch pan, pinch, long press, cancel, exact save and undo OK");
}
