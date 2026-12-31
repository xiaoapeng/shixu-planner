import assert from "node:assert/strict";
import { once } from "node:events";
import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { owner } from "../../portable/factory.mjs";
import { handle } from "../../src/server/service.ts";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect();
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const url =
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha";
  let revision;
  const request = async (op, data, extra = {}) => {
    const response = await handle(
      db,
      owner,
      {
        op,
        group: "demo",
        revision,
        data,
        planning: true,
        resources: true,
        dualDelivery: true,
        featureTree: true,
        dependencyTree: true,
        ...extra,
      },
      "",
    );
    const value = await response.json();
    assert.equal(response.status, 200, value.error);
    revision = value.revision;
    return value;
  };
  const { data } = await request("read");
  const p = data.projects[0],
    f = p.features[0],
    t = f.tasks[0];
  // The original snapshot has a rest day on Friday. Do not use the
  // subsequently modified calendar when comparing it with Monday.
  data.calendar["2027-01-08"] = false;
  t.days = 5;
  t.delivery = { repair: 1, unit: "work", testDays: 1, strategy: "parallel" };
  t.delivery.releaseBaseline = "2027-01-12";
  t.baseline = "2027-01-18";
  f.baseline = "2027-01-19";
  const weekend = {
    id: "weekend",
    name: "周末上线",
    mode: "event",
    start: "2027-01-08",
    owner: "",
    rate: 1,
    days: 0,
  };
  f.tasks.push(weekend);
  await request("save", data, { viewer: owner.id, restorePlan: true });
  const original = revision;
  const initial = await browser.newPage();
  await signIn(initial, server);
  await initial.goto(url);
  await initial.locator('[data-rel-row="at0"] .childName').waitFor();
  assert.equal(await initial.locator(".basePin").count(), 0);
  const childHeights = async (client) =>
    client
      .locator(".scheduleGroup")
      .first()
      .locator(".row.child")
      .evaluateAll((rows) =>
        rows.map((el) => el.getBoundingClientRect().height),
      );
  const normal = await childHeights(initial);
  assert.ok(
    normal.length > 1 && normal.every((x) => x === normal[1]),
    "展开汇总首个双阶段执行项不应额外增高 " + normal,
  );
  assert.doesNotMatch(
    await initial
      .locator('[data-rel-row="at0"] .planLabel')
      .getAttribute("title"),
    /基线|延期/,
  );
  await initial.close();
  delete data.calendar["2027-01-08"];
  t.start = "2027-01-05";
  await request("save", data);
  const baseline = revision;
  t.start = "2027-01-06";
  weekend.start = "2027-01-09";
  f.tasks.push({
    id: "newcode",
    name: "新增项目任务",
    owner: "",
    days: 1,
    rate: 1,
    start: "2027-01-06",
  });
  p.review = { original, baseline };
  await request("save", data);
  const unchanged = revision;
  for (const width of [1280, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: 810 },
      isMobile: width === 320,
      hasTouch: width === 320,
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page, server);
    await page.goto(url);
    const row = (id) => page.locator('[data-rel-row="' + id + '"]');
    const button = (name, scope = page) =>
      scope.getByRole("button", { name, exact: true });
    const dialog = page.locator("dialog[open]");
    await button("全局").click();
    await row(t.id)
      .locator(".releaseComparison .basePin")
      .waitFor({ state: "attached" });
    const compared = await childHeights(page);
    assert.ok(
      compared.length > 1 && compared.every((x) => x === compared[1]),
      "同一基线下的执行项应等高 " + compared,
    );
    const allGates = button("显示按期基线");
    assert.equal(await allGates.getAttribute("aria-pressed"), "false");
    const steady = row("at1");
    const normalPin = steady.locator(".basePin").first();
    assert.ok(await normalPin.count());
    assert.equal(await normalPin.isVisible(), false);
    assert.doesNotMatch(await steady.innerText(), /按期/);
    assert.ok(await row(t.id).locator(".basePin").first().isVisible());
    if (width === 320) {
      const lane = steady.locator(".lane");
      await lane.tap({ position: { x: 6, y: 6 } });
      await normalPin.waitFor();
      assert.equal(await steady.getAttribute("data-reading"), "true");
      // A double click on a date is reserved for creating a task.
      await lane.tap({ position: { x: 78, y: 6 } });
      assert.equal(await dialog.count(), 0);
    } else {
      await steady.locator(".childName").hover();
      await normalPin.waitFor();
      assert.match(await steady.innerText(), /按期/);
      await page.mouse.move(1, 1);
    }
    await normalPin.waitFor({ state: "hidden" });
    await allGates.click();
    assert.equal(await allGates.getAttribute("aria-pressed"), "true");
    await normalPin.waitFor();
    assert.match(await steady.innerText(), /按期/);
    assert.deepEqual(await childHeights(page), compared);
    await allGates.click();
    await normalPin.waitFor({ state: "hidden" });
    const full = await button("全屏").boundingBox();
    const menu = await button("筛选").boundingBox();
    assert.ok(Math.abs(full.y - menu.y) < 8, "全屏不应在基线选择时被挤到新行");
    const comparison = page.getByLabel("时间轴对比基线");
    assert.equal(await comparison.inputValue(), "approved");
    assert.match(
      await row(t.id).locator(".planLabel").getAttribute("title"),
      /准出基线 2027-01-08.*延期 1 工作日.*基线 2027-01-11.*延期 1 工作日/,
    );
    assert.match(
      await row(weekend.id).locator(".planLabel").getAttribute("title"),
      /日期较晚.*相差 0 工作日/,
    );
    assert.match(
      await row(weekend.id).locator(".varianceMeta").innerText(),
      /较晚/,
    );
    assert.equal(
      await row(weekend.id)
        .locator(".varianceMeta")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
      "休息日提示应在行内展示",
    );
    assert.match(await row("newcode").innerText(), /基线后新增/);
    assert.equal(await row("newcode").locator(".basePin").count(), 0);
    if (process.env.BASELINE_SCREEN)
      await page.screenshot({ path: "work/basetime-" + width + ".png" });
    assert.deepEqual(
      await row(t.id).evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return [...el.querySelectorAll(".planName,.varianceMeta")]
          .filter((x) => {
            const bounds = x.getBoundingClientRect();
            return (
              bounds.top < rect.top ||
              bounds.bottom > rect.bottom ||
              x.scrollWidth > x.clientWidth + 1
            );
          })
          .map((x) => x.innerText);
      }),
      [],
      "双节点名称、准出与交付偏差必须在行内可见",
    );
    if (width >= 1000) {
      const header = row(f.id);
      const first = row(t.id);
      const flush = async () => {
        const top = (await header.boundingBox()).y;
        const start = (await first.boundingBox()).y;
        assert.ok(
          Math.abs(start - top) < 1,
          "展开双阶段 L2 后首项上方多出 " + (start - top) + "px",
        );
      };
      await flush();
      const groups = page.locator(".scheduleGroup");
      const groupHeights = () =>
        groups.evaluateAll((nodes) =>
          nodes.map((el) => el.getBoundingClientRect().height),
        );
      const heights = await groupHeights();
      assert.ok(heights.length > 1);
      for (const group of await groups.all()) {
        const label = await group.locator(".parent").boundingBox();
        const child = await group.locator(".child").first().boundingBox();
        assert.ok(Math.abs(label.y - child.y) < 1, "普通基线也应与首项并排");
      }
      const pins = header.locator(".comparison > i");
      assert.ok((await pins.count()) >= 4);
      const bar = await first.locator(".bar").boundingBox();
      for (const pin of await pins.all()) {
        const box = await pin.boundingBox();
        assert.ok(
          box.y >= (await header.boundingBox()).y &&
            box.y + box.height <= bar.y,
          "汇总标记不遮挡首项",
        );
      }
      const anchor = page.getByLabel("定位日期");
      await anchor.fill("2027-03-01");
      assert.equal(await pins.count(), 0);
      assert.deepEqual(
        await groupHeights(),
        heights,
        "横滑到标记范围外不能使其他行上下跳动",
      );
      await flush();
      assert.ok(
        Math.abs(
          (await first.locator(".lane").boundingBox()).y -
            (await header.boundingBox()).y,
        ) < 1,
        "时间窗外的对比标记不留空位",
      );
      await button("全局").click();
      for (let n = 0; n < 3; n++) {
        await header.locator(".featureName").click();
        assert.equal(await first.count(), 0);
        await header.locator(".featureName").click();
        await flush();
      }
    }
    if (width === 320) {
      await button("视图").tap();
      await button("仅执行项").tap();
      await button("视图").tap();
      await button("日").tap();
      const firstLane = row(t.id).locator(".lane");
      // Chrome touch adjustment can dispatch to the nearest clickable lane
      // even when the original contact is below its bottom edge.
      await firstLane.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const above = document.querySelector(".markRow .lane");
        const pos = {
          bubbles: true,
          clientX: rect.left + 14,
          clientY: rect.top + 4,
          pointerType: "touch",
          isPrimary: true,
          pointerId: 73,
        };
        for (const type of ["pointerdown", "pointerup"])
          above.dispatchEvent(new PointerEvent(type, pos));
        above.dispatchEvent(
          new MouseEvent("click", { ...pos, detail: 1, clientY: rect.top - 4 }),
        );
      });
      assert.equal(await dialog.count(), 0, "触碰首行空白不应打开上方里程碑");
      assert.equal(await row(t.id).getAttribute("data-reading"), "true");
      await button("全局").tap();
      await button("视图").tap();
      await button("仅执行项").tap();
      await button("视图").tap();
    }
    await comparison.selectOption("original");
    assert.match(
      await row(t.id).locator(".planLabel").getAttribute("title"),
      /准出基线 2027-01-07.*延期 1 工作日.*基线 2027-01-11.*延期 1 工作日/,
    );
    assert.equal(
      await page
        .locator(".toolbar")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      true,
    );
    await row(t.id).locator(".childName").click();
    await dialog.locator(".dualGates").waitFor();
    assert.equal(await dialog.getByLabel(/基线/).count(), 0);
    assert.match(await dialog.locator(".dualGates").innerText(), /基线 1\/8/);
    await button("取消", dialog).click();
    await row(f.id).locator(".more").click();
    assert.equal(await dialog.getByLabel("基线交期").count(), 0);
    await button("取消", dialog).click();
    const versions = [];
    page.on("request", (req) => {
      if (req.method() !== "POST" || !req.url().endsWith("/api/plan")) return;
      const body = req.postDataJSON();
      if (body.op === "version") versions.push([body.project, body.revision]);
    });
    await button("基线").click();
    await dialog.waitFor();
    await dialog.locator(".blRecord").first().waitFor();
    assert.deepEqual(versions, [[p.id, baseline]], "只取当前版本和项目");
    assert.equal(await dialog.getByRole("button", { name: /补齐/ }).count(), 0);
    const archive = dialog.locator(".blArchive");
    await archive.locator("summary").click();
    assert.match(await archive.innerText(), /开发准出 2027-01-12/);
    assert.match(await archive.innerText(), /完整交付 2027-01-18/);
    await dialog.locator("header button").first().click();
    await button("项目复盘").click();
    await button("基线管理").click();
    await dialog.getByLabel("查找特性").fill("周末\u200b上线");
    await dialog.getByText(/日期较晚.*相差 0 个工作日/).waitFor();
    await dialog.getByLabel("查找特性").fill(t.name);
    await dialog
      .locator(".blRecord")
      .getByText(t.name, { exact: true })
      .first()
      .waitFor();
    if (process.env.BASELINE_SCREEN)
      await page.screenshot({
        path: "work/promise-release/manager-" + width + ".png",
      });
    await button("立项 V" + original, dialog).click();
    await dialog.getByText("基线 2027-01-07", { exact: true }).waitFor();
    await dialog.locator("header button").first().click();
    assert.deepEqual(
      versions,
      [
        [p.id, baseline],
        [p.id, original],
      ],
      "管理和复盘共享已核对的版本",
    );
    const check = await request("read");
    assert.equal(check.revision, unchanged);
    const stored = check.data.projects[0].features[0];
    assert.equal(stored.baseline, "2027-01-19");
    assert.equal(stored.tasks[0].baseline, "2027-01-18");
    assert.equal(stored.tasks[0].delivery.releaseBaseline, "2027-01-12");
    assert.deepEqual(errors, []);
    await page.close();
  }
  // A late actual release affects the title and bar tooltip, but never
  // stretches the saved effort curve.
  p.features = [];
  p.rootTasks = [
    {
      id: "lateRelease",
      name: "延期准出",
      owner: "p2",
      days: 2,
      rate: 1,
      start: "2024-03-04",
      delivery: {
        repair: 1,
        unit: "work",
        testDays: 1,
        strategy: "parallel",
        actual: "2024-03-12",
      },
    },
  ];
  p.from = "2024-03-01";
  p.to = "2024-03-29";
  p.marks = [];
  p.phases = [];
  await request("save", data);
  const detail = await browser.newPage();
  detail.setDefaultTimeout(5000);
  await signIn(detail, server);
  await detail.goto(url);
  await detail.getByRole("button", { name: "全局", exact: true }).click();
  const late = detail.locator('[data-rel-row="lateRelease"]');
  assert.match(
    await late.locator(".planLabel").getAttribute("title"),
    /预计交期 2024-03-12/,
  );
  assert.match(
    await late.locator(".dualBar").getAttribute("title"),
    /计划 2024-03-04 至 2024-03-05.*完整交付 2024-03-12/,
  );
  await detail.close();
  console.log("项目基线 · 双阶段、历史日历、只读切换、新增及手机布局通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
