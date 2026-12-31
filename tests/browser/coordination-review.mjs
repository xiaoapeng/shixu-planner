import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { owner } from "../../portable/factory.mjs";
import { handle } from "../../src/server/service.ts";
import { analyze } from "../../src/domain/plan.ts";
import { firmwarePlan } from "../fixtures/coordination.mjs";
import { signIn } from "../session-client.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
assert.equal((await db.one("PRAGMA database_list")).file, "");
const server = makeServer(db);
const realNow = Date.now;
const today = new Date("2026-12-31T03:00:00Z");
Date.now = () => today.getTime();
const errors = [],
  writes = [];
let browser;
const invoke = async (op, extra) => {
  const res = await handle(
    db,
    owner,
    {
      op,
      group: "demo",
      planning: true,
      featureTree: true,
      resources: true,
      dualDelivery: true,
      dependencyTree: true,
      ...extra,
    },
    "",
  );
  const reply = await res.json();
  assert.equal(res.status, 200, reply.error);
  return reply;
};
async function begin(width, member = "p2") {
  const mobile = width <= 430;
  const page = await browser.newPage({
    viewport: { width, height: mobile ? 844 : 768 },
    isMobile: mobile,
    hasTouch: mobile,
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (req) => {
    if (!req.url().endsWith("/api/plan")) return;
    const action = req.postDataJSON().op;
    if (!["read", "poll", "list"].includes(action)) writes.push(action);
  });
  await page.clock.setFixedTime(today);
  await signIn(page, server);
  await page.goto("http://127.0.0.1:" + server.address().port);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const press = (el) => (mobile ? el.tap() : el.click());
  await press(button("排期工具"));
  await page.getByLabel("试排成员").selectOption(member);
  await press(button("开始试排"));
  const dialog = page.locator("dialog[open]");
  const checked = () =>
    dialog
      .locator(".trialRow input:checked")
      .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  const shot = async (name) => {
    if (process.env.COORD_SCREEN)
      await page.screenshot({
        path: "work/coord-" + width + "-" + name + ".png",
      });
  };
  await dialog.waitFor();
  await page.evaluate(() => document.fonts.ready);
  return { page, button, dialog, press, checked, shot };
}

async function selectTwo(ready) {
  const { page, dialog, checked, shot } = await begin(390);
  // Hold the first real worker so both the early and late paths use
  // the original finger coordinates, without Playwright following the row.
  if (!ready)
    await page.evaluate(() => {
      window.Worker = class extends Worker {
        postMessage(...args) {
          if (window.held) return super.postMessage(...args);
          window.held = this;
        }
        terminate() {
          if (this === window.held) window.firstCancelled = true;
          super.terminate();
        }
      };
    });
  const coords = async () =>
    await Promise.all(
      ["登录与鉴权", "车控接口定义"].map(async (name) => {
        const r = await dialog
          .getByRole("checkbox", { name, exact: true })
          .boundingBox();
        return [r.x + r.width / 2, r.y + r.height / 2];
      }),
    );
  const points = await coords();
  await page.touchscreen.tap(...points[0]);
  if (ready) await dialog.locator(".coordOption").first().waitFor();
  else await page.waitForFunction(() => !!window.held);
  await shot(ready ? "ready" : "late");
  const after = await coords();
  await page.touchscreen.tap(...points[1]);
  assert.deepEqual(
    await checked(),
    ["登录与鉴权", "车控接口定义"],
    JSON.stringify({ ready, points, after }),
  );
  assert.ok(
    Math.abs(after[1][1] - points[1][1]) < 2,
    JSON.stringify({ ready, points, after }),
  );
  await dialog
    .locator(".coordCaption")
    .filter({ hasText: /已选 2 项/ })
    .waitFor();
  if (!ready)
    assert.equal(await page.evaluate(() => window.firstCancelled), true);
  assert.ok(Math.abs((await coords())[1][1] - points[1][1]) < 2);
  await page.close();
  console.log(
    "390px 连选时保持第二个勾选框位置",
    ready ? "先完成比较" : "后完成比较",
    points,
    after,
  );
}

const task = (id, name, days = 1, extra = {}) => ({
  id,
  name,
  owner: "lin",
  start: "2027-01-04",
  rate: 1,
  days,
  ...extra,
});
async function dailyLoads() {
  const { data, owner } = firmwarePlan();
  data.projects[0].rootTasks = [
    task("mqtt", "MQTT客户端", 1.12, { rate: 0.8, profile: [0.98] }),
  ];
  data.projects[1].rootTasks = [
    task("csv", "CSV序列化器", 0.48, { rate: 0.4, profile: [0.35] }),
  ];
  await invoke("save", { revision: (await invoke("read")).revision, data });
  for (const width of [1366, 320]) {
    const { page, dialog, button, press, shot } = await begin(width, owner);
    await press(button("选中冲突项"));
    await press(button("核对变更 · 2 项"));
    await shot("daily");
    const day = dialog.getByRole("region", { name: "冲突日投入" });
    assert.ok(await day.isVisible(), "核对时先看到跨项目冲突日投入变化");
    const text = await day.innerText();
    assert.match(text, /2027-01-04/);
    assert.match(text, /1.33\s*→\s*1 人日/);
    assert.match(text, /控制板[^]*MQTT客户端[^]*0.98\s*→\s*0.8/);
    assert.match(text, /边缘终端[^]*CSV序列化器[^]*0.35\s*→\s*0.2/);
    assert.equal(
      await dialog
        .locator(".trialRow")
        .filter({ hasText: /交期不变/ })
        .count(),
      2,
    );
    assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
    await press(button("返回调整"));
    const quick = button("核对推荐 · 1 项");
    await press(quick);
    assert.equal(await dialog.locator(".trialRow").count(), 1);
    await page.keyboard.press("Escape");
    assert.ok(await quick.evaluate((el) => el === document.activeElement));
    assert.ok(await button("核对变更 · 2 项").isEnabled());
    await page.close();
  }
  console.log("交期不变，逐日核对两个项目从1.33降至1人日");
}

async function blockedReview() {
  const { data, owner } = firmwarePlan();
  data.projects[0].rootTasks = [
    task("link", "接口"),
    task("boardtest", "硬件测试"),
  ];
  data.projects[1].rootTasks = [
    task("verify", "验收", 1, {
      owner: "xu",
      start: "2027-01-05",
      locked: true,
      predecessors: [{ id: "boardtest", lag: 0 }],
    }),
    task("duty", "值守", 1, { locked: true, start: "2027-01-11" }),
    task("support", "现场支持", 0.3, { locked: true, start: "2027-01-11" }),
  ];
  await invoke("save", { revision: (await invoke("read")).revision, data });
  const original = await invoke("read");
  for (const width of [390, 1366]) {
    const { page, dialog, button, press, shot, checked } = await begin(
      width,
      owner,
    );
    await press(button("智能试排"));
    await button("减少延期").waitFor();
    await shot("recommend");
    const review = button("核对推荐 · 1 项");
    assert.ok(await review.isEnabled({ timeout: 1200 }));
    assert.equal(await dialog.locator(".coordOption").count(), 1);
    const manual = await checked();
    assert.deepEqual(manual, ["接口", "硬件测试"]);
    await review.press("Enter");
    await shot("remaining");
    const day = dialog.getByRole("region", { name: "冲突日投入" });
    assert.match(await day.innerText(), /2027-01-11[^]*超出 0.3 人日/);
    assert.match(await day.innerText(), /现场支持[^]*0.3 人日/);
    await day.getByLabel("核对冲突日").selectOption("2027-01-04");
    assert.match(await day.innerText(), /接口[^]*1 → 0 人日/);
    assert.equal(await dialog.locator(".trialRow").count(), 1);
    assert.equal((await invoke("read")).revision, original.revision);
    const field = dialog.getByLabel("发布原因");
    await field.fill("保证验收日期");
    await page.keyboard.press("Escape");
    assert.deepEqual(await checked(), manual);
    assert.equal(await dialog.locator(".trialChoices button").count(), 2);
    await press(review);
    assert.equal(await field.inputValue(), "保证验收日期");
    await press(button("返回调整"));
    assert.deepEqual(await checked(), manual);
    assert.equal(await dialog.locator(".trialChoices button").count(), 2);
    assert.deepEqual(writes, []);
    if (width === 1366) {
      await press(review);
      await press(button("确认发布 · 1 项"));
      await dialog.waitFor({ state: "hidden" });
      const saved = await invoke("read");
      assert.equal(saved.revision, original.revision + 1);
      assert.deepEqual(writes, ["publish"]);
      const now = analyze(saved.data);
      assert.equal(now.items.get("link").end, "2027-01-05");
      assert.equal(now.items.get("boardtest").end, "2027-01-04");
      assert.deepEqual(
        now.conflicts.map((c) => [c.day, c.used]),
        [["2027-01-11", 1.3]],
      );
    }
    await page.close();
  }
  console.log(
    "手排受阻可直接核对推荐，保留原选择、原因和仅一份新草稿，确认后一次发布",
  );
}
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  for (const run of [
    () => selectTwo(true),
    () => selectTwo(false),
    dailyLoads,
    blockedReview,
  ]) {
    try {
      await run();
    } catch (e) {
      errors.push(e.stack);
    }
  }
  assert.deepEqual(errors, []);
} finally {
  Date.now = realNow;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
