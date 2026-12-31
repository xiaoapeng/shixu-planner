import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

function setup(project, data, side = 9) {
  const sources = Array.from({ length: side }, (_, i) =>
    i ? "src" + (i + 1) : "a",
  );
  const targets = Array.from({ length: side }, (_, i) => "dst" + (i + 1));
  const effort = side > 20 ? 0.01 : 0.05;
  data.calendar["2027-02-01"] = false;
  project.from = "2027-01-04";
  project.to = "2027-02-26";
  const order = [...sources, ...targets];
  project.studio = { order, batches: [sources, targets], fixed: [] };
  project.rootTasks = order.map((id, i) => {
    const source = sources.includes(id);
    return {
      id,
      name:
        i === 1 ? "接口2→评审" : (source ? "接口" : "验收") + ((i % side) + 1),
      owner: source ? "p2" : "p0",
      days: effort,
      rate: effort,
      start: "2027-01-29",
      actual: source ? "2027-01-31" : "2027-02-01",
      ...(!source && {
        predecessors: sources.map((id) => ({ id, type: "FF", lag: 0 })),
      }),
    };
  });
}

async function wirePoint(page, wire) {
  // Two collapsed rows fit without a vertical scrollbar. Wait for the
  // board to reclaim its gutter before sampling the SVG click position.
  await page.waitForFunction(
    () =>
      document
        .querySelector(".studioView")
        ?.style.getPropertyValue("--studio-gutter") === "0px",
  );
  return wire.evaluate((path) => {
    const point = path
      .getPointAtLength(path.getTotalLength() / 2)
      .matrixTransform(path.getScreenCTM());
    return { x: point.x, y: point.y };
  });
}

async function openWire(page, wire, mobile) {
  const { x, y } = await wirePoint(page, wire);
  if (mobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

async function mixedRisks({ page, dialog, btn, read }) {
  const mobile = process.env.WB_MOBILE === "1";
  for (const name of ["全局", "折叠A批", "折叠B批"]) {
    if (mobile) await btn(name).tap();
    else await btn(name).click();
  }
  const stacks = dialog.locator("[data-studio-edge]");
  assert.deepEqual(
    await stacks.evaluateAll((elements) =>
      elements.map((el) => [
        el.classList.contains("danger"),
        Number(el.dataset.studioCount),
      ]),
    ),
    [
      [false, 54],
      [true, 27],
    ],
    "同一位置的普通线和风险线分层绘制",
  );
  await openWire(page, stacks.last().locator(".hit"), mobile);
  const pairs = dialog.locator(".studioPair");
  await pairs.first().waitFor();
  const titles = new Set();
  let riskCount = 0;
  for (const value of ["1", "2", "3"]) {
    await dialog.getByLabel("依赖页码").selectOption(value);
    for (const row of await pairs.allInnerTexts()) {
      titles.add(row.split("\n")[0]);
      if (row.includes("需核对日期")) riskCount++;
    }
  }
  assert.equal(titles.size, 81);
  assert.equal(riskCount, 27);
  assert.equal((await read()).revision, 2);
}

async function visibleDays({ page, dialog, btn, read }) {
  const mobile = process.env.WB_MOBILE === "1";
  const click = (el) => (mobile ? el.tap() : el.click());
  await click(btn("全局"));
  for (const name of ["A", "B"]) await click(btn("折叠" + name + "批"));
  await click(dialog.getByRole("checkbox", { name: "休息日", exact: true }));
  const svg = dialog.locator("svg.studioPaths");
  const hits = svg.locator("[data-studio-edge] .hit");
  await hits.nth(575).waitFor({ state: "attached" });
  const point = await wirePoint(page, hits.first());
  const hitSet = () =>
    page.evaluate((pt) => {
      return document
        .elementsFromPoint(pt.x, pt.y)
        .filter((el) => el.matches("[data-studio-edge] .hit"))
        .map((el) => el.parentNode.dataset.studioEdge);
    }, point);
  const before = await hitSet();
  assert.ok(before.length > 1);
  const layer = await svg.elementHandle();
  await click(btn("依赖 576"));
  const search = dialog.getByLabel("搜索依赖", { exact: true });
  await search.waitFor();
  assert.equal(
    await svg.isVisible(),
    false,
    "核对依赖期间暂停绘制密集的背景连线",
  );
  await search.pressSequentially("src24 dst24");
  assert.match(
    await dialog.locator(".studioPair b").innerText(),
    /接口24.*→.*验收24/s,
  );
  await page.keyboard.press("Escape");
  assert.equal(await search.inputValue(), "");
  assert.equal(await svg.isVisible(), false);
  await page.keyboard.press("Escape");
  await svg.waitFor();
  assert.ok(
    await layer.evaluate((el) => el.isConnected),
    "搜索期间保留原连线层",
  );
  assert.equal(await hits.count(), 576);
  assert.deepEqual(await hitSet(), before, "关闭后同一位置命中原来的一组连线");
  await openWire(page, hits.first(), mobile);
  await dialog.locator(".studioPair").first().waitFor();
  await click(btn("关闭操作面板"));
  await svg.waitFor();
  assert.deepEqual(await hitSet(), before);
  assert.equal((await read()).revision, 2);
}

async function exercise({ page, dialog, btn, read }) {
  const mobile = process.env.WB_MOBILE === "1";
  const click = (locator) => (mobile ? locator.tap() : locator.click());
  const initial = await read();
  await click(btn("全局"));
  for (const name of ["折叠A批", "折叠B批"]) await click(btn(name));
  const pairs = dialog.locator(".studioPair");
  const search = dialog.getByLabel("搜索依赖", { exact: true });
  const pageNumber = dialog.getByLabel("依赖页码", { exact: true });
  const titles = () => pairs.locator("b").allInnerTexts();
  await click(btn("依赖 81"));
  await pairs.first().waitFor();
  assert.ok(
    await dialog.locator("svg.studioPaths").isVisible(),
    "只有一条汇总线时保留背景",
  );
  assert.equal(await pairs.count(), 40, "工具栏只挂载首 40 条依赖");
  const isolation = await dialog.locator(".studioMain").evaluate((main) =>
    Array.from(main.querySelectorAll("input,select,button,[tabindex='0']"))
      .filter((control) => !control.closest("[inert]") && !control.disabled)
      .map((control) => control.className),
  );
  assert.deepEqual(isolation, [], "核对依赖时不能操作底层排期控件");
  const first = await titles();
  await click(btn("下一页依赖"));
  assert.equal(await pageNumber.inputValue(), "2");
  const second = await titles();
  assert.equal(second.length, 40);
  await click(btn("上一页依赖"));
  assert.deepEqual(await titles(), first);
  await btn("下一页依赖").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  assert.equal(await pageNumber.inputValue(), "3");
  assert.ok(
    await pageNumber.evaluate((el) => el === document.activeElement),
    "到达末页后可直接选页",
  );
  await btn("上一页依赖").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  assert.ok(
    await pageNumber.evaluate((el) => el === document.activeElement),
    "返回首页后可直接选页",
  );
  await search.fill("不存在的任务");
  assert.equal(await pairs.count(), 0);
  await dialog.getByText(/没有匹配的依赖/).waitFor();
  const copied = first.find((title) => title.includes("接口2→评审"));
  await search.fill(copied.split(" → ")[0]);
  assert.equal(await pairs.count(), 9);
  await search.fill(copied);
  assert.deepEqual(await titles(), [copied]);
  await search.fill("");
  await pageNumber.selectOption("3");
  assert.equal(await pairs.count(), 1);
  assert.equal(new Set([...first, ...second, ...(await titles())]).size, 81);
  await search.fill("dst9");
  await pairs.nth(8).waitFor();
  assert.equal(await pairs.count(), 9);
  for (const label of await titles()) assert.match(label, /→.*验收9/s);
  await page.keyboard.press("Escape");
  assert.equal(await search.inputValue(), "");
  await pairs.nth(39).waitFor();
  assert.equal(await pairs.count(), 40);
  await page.keyboard.press("Escape");
  await pairs.first().waitFor({ state: "hidden" });

  // 两个批次的实际结束日均被隐藏，81 条连线在同一工作日边界重合。
  const wire = dialog.locator("[data-studio-edge] .hit");
  assert.equal(await wire.count(), 1, "折叠后同层同位置的 81 条依赖只画一次");
  assert.equal(
    await dialog
      .locator("[data-studio-edge]")
      .getAttribute("data-studio-count"),
    "81",
  );
  await openWire(page, wire, mobile);
  await pairs.first().waitFor();
  assert.equal(await pairs.count(), 40, "重叠连线入口只挂载首 40 条依赖");
  await pageNumber.selectOption("3");
  assert.equal(await pairs.count(), 1);
  await search.fill("接口9");
  await pairs.nth(8).waitFor();
  assert.equal(await pairs.count(), 9);
  for (const label of await titles()) assert.match(label, /接口9.*→/s);
  await search.fill("接口9 验收8");
  assert.equal(await pairs.count(), 1);
  const chosen = pairs.filter({ hasText: "验收8" });
  await click(btn("解除依赖", chosen));
  await btn("依赖 80").waitFor();
  assert.equal(
    await dialog
      .locator("[data-studio-edge]")
      .getAttribute("data-studio-count"),
    "80",
  );
  await click(btn("撤销"));
  await btn("依赖 81").waitFor();
  assert.equal(
    await dialog
      .locator("[data-studio-edge]")
      .getAttribute("data-studio-count"),
    "81",
  );
  await click(btn("重做"));
  await btn("依赖 80").waitFor();
  assert.equal((await read()).revision, initial.revision);
  await click(btn("预览更改"));
  await click(btn("确认保存"));
  await dialog.waitFor({ state: "hidden" });
  const latest = await read();
  const expected = structuredClone(initial.data);
  const target = expected.projects[0].rootTasks.find((t) => t.id === "dst8");
  target.predecessors = target.predecessors.filter((e) => e.id !== "src9");
  assert.equal(latest.revision, initial.revision + 1);
  assert.deepEqual(latest.data, expected);
}

const original = process.env.WB_MOBILE;
try {
  for (const mobile of ["0", "1"]) {
    process.env.WB_MOBILE = mobile;
    await studio((p, data) => setup(p, data, 24), visibleDays, "2027-02-03");
    await studio(setup, exercise, "2027-02-03");
    await studio(
      (project, data) => {
        setup(project, data);
        for (const task of project.rootTasks) {
          for (const predecessor of task.predecessors?.slice(0, 3) ?? [])
            predecessor.lag = 3;
        }
      },
      mixedRisks,
      "2027-02-03",
    );
  }
} finally {
  if (original === undefined) delete process.env.WB_MOBILE;
  else process.env.WB_MOBILE = original;
}
console.log(
  "桌面和 390px 触屏均可分页核对 81 条依赖，搜索后只解除所选关系，撤销和重做正确",
);
