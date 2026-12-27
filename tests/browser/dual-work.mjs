import { handle } from "../../src/server/service.ts";
import { owner } from "../../portable/factory.mjs";
import { signIn } from "../session-client.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { add } from "../../src/domain/plan.ts";
import { today } from "../../src/runtime.ts";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(),
  server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const url =
    "http://127.0.0.1:" +
    server.address().port +
    "/?group=demo&project=alpha&view=mine";
  const p = await browser.newPage({
    viewport: { width: 320, height: 680 },
    isMobile: true,
    hasTouch: true,
  });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(5500);
  await signIn(p, server);
  async function api(op, args = {}) {
    const res = await handle(
      db,
      owner,
      {
        op,
        group: "demo",
        dualDelivery: true,
        featureTree: true,
        resources: true,
        planning: true,
        dependencyTree: true,
        ...args,
      },
      "",
    );
    const body = await res.json();
    assert.equal(res.status, 200, body.error);
    return body;
  }
  const { data, revision } = await api("read");
  const task = data.projects[0].features[0].tasks[1];
  task.delivery = {
    repair: 1,
    strategy: "parallel",
    testDays: 5,
    unit: "work",
  };
  task.start = add(today(), 1);
  const saved = await api("save", { data, revision });
  await api("bind", {
    revision: saved.revision,
    person: task.owner,
    account: owner.id,
  });
  await p.goto(url);
  const btn = (name, where = p) =>
    where.getByRole("button", { name, exact: true });
  const dialog = p.getByRole("dialog", { name: "任务详情" });
  const card = p.locator(".mineEntry").filter({ hasText: task.name });
  const layout = async () =>
    assert.ok(
      await dialog.evaluate((d) =>
        [d, ...d.querySelectorAll(".body,.workLedger,.deliveryProgress")].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
    );
  await btn("全部").tap();
  await card.tap();
  await dialog.locator(".workLedger > summary").tap();
  await dialog.getByLabel("实际人日").fill("0.75");
  await layout();
  await btn("确认实际投入", dialog).tap();
  await dialog
    .locator(".workLedger > summary")
    .filter({ hasText: "0.75 人日" })
    .waitFor();
  assert.equal((await api("read")).work.ledger[0].days, 0.75);
  async function transition(name, release = false) {
    await btn(name, dialog).tap();
    if (release) {
      const input = dialog.getByRole("checkbox");
      assert.equal(await input.isChecked(), false);
      await input.check();
    }
    await layout();
    await btn("确认" + name, dialog).tap();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  }
  await transition("开发准出", true);
  const record = async () =>
    (await api("read")).data.projects[0].features[0].tasks[1];
  assert.equal((await record()).delivery.freeDevelopment, today());
  await card.filter({ hasText: "验收中" }).tap();
  await transition("开始修复");
  await card.filter({ hasText: "修复中" }).tap();
  await dialog.locator(".workLedger > summary").tap();
  assert.equal(await dialog.getByLabel("投入阶段").inputValue(), "repair");
  await dialog.getByLabel("实际人日").fill("0");
  await btn("确认实际投入", dialog).tap();
  await dialog.getByText("已确认明细 · 2 条", { exact: true }).waitFor();
  await transition("提交回归");
  await card.filter({ hasText: "验收中" }).tap();
  await transition("完整交付", true);
  assert.equal((await record()).actual, today());
  assert.equal((await record()).delivery.freeRepair, today());
  await card.filter({ hasText: "已交付" }).tap();
  await transition("重新打开");
  assert.equal((await record()).delivery.repairing, true);
  assert.equal((await api("read")).work.ledger.length, 2);
  // The last workflow transition is older than page one. It must not
  // appear twice when the server also sends it for date validation.
  let current = await api("read");
  async function log(day, days) {
    current = await api("logEffort", {
      revision: current.revision,
      stage: "repair",
      task: task.id,
      day,
      days,
    });
  }
  for (let i = 1; i <= 21; i++) await log(add(today(), -i), 0.25);
  for (let i = 1; i <= 20; i++) await log(today(), i / 100);
  await p.reload();
  await btn("全部").tap();
  await card.tap();
  await dialog.locator(".workLedger > summary").tap();
  await dialog.getByText("已确认明细 · 23 条", { exact: true }).tap();
  const confirmed = dialog.locator(".workLedger .wlHistory > div");
  assert.equal(await confirmed.count(), 20);
  await btn("查看更多明细", dialog).tap();
  assert.equal(await confirmed.count(), 23);
  await dialog.getByText("流转与投入记录 · 48 条", { exact: true }).tap();
  const history = dialog.locator(".executionHistory .wlHistory > div");
  assert.equal(await history.count(), 20);
  assert.match(await history.first().innerText(), /修复 0\.2 人日/);
  assert.match(await history.last().innerText(), /修复 0\.01 人日/);
  let failOnce = true;
  const offsets = [];
  await p.route("**/api/plan", (route) => {
    const body = route.request().postDataJSON();
    if (body.op !== "workHistory") return route.continue();
    offsets.push(body.offset);
    if (!failOnce) return route.continue();
    failOnce = false;
    return route.fulfill({ status: 503, json: { error: "暂时无法读取" } });
  });
  const more = btn("加载更早记录", dialog);
  await more.tap();
  await dialog.locator(".executionHistory [role=alert]").waitFor();
  assert.equal(await history.count(), 20);
  await more.tap();
  await history.nth(39).waitFor();
  await more.tap();
  await history.nth(47).waitFor();
  assert.deepEqual(offsets, [20, 20, 40]);
  assert.equal(await more.count(), 0);
  assert.equal(await history.filter({ hasText: "重新打开" }).count(), 1);
  assert.match(await history.last().innerText(), /开发 0\.75 人日/);
  await layout();
  // A newer revision invalidates the fetched pages and local list limit.
  await log(today(), 0);
  await dialog.getByText("流转与投入记录 · 49 条", { exact: true }).waitFor();
  assert.equal(await history.count(), 20);
  assert.equal(await confirmed.count(), 20);
  assert.match(await history.first().innerText(), /修复 0 人日/);
  assert.deepEqual(errors, []);
  console.log("320px 触屏实际投入、双阶段流转、长台账分页、重试和版本切换通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
