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
  const context = await browser.newContext({
    viewport: { width: 320, height: 680 },
    isMobile: true,
    hasTouch: true,
  });
  const p = await context.newPage();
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
  // Keep this clock local to the transition dialog. A release request can
  // reach the service a day later even if the user clicked before midnight.
  const clockTab = await browser.newPage({
    storageState: await context.storageState(),
    viewport: { width: 320, height: 680 },
  });
  clockTab.setDefaultTimeout(5000);
  const midnight = Date.parse(today() + "T00:00:00+08:00");
  await clockTab.clock.install({ time: new Date(midnight - 60000) });
  await clockTab.clock.pauseAt(new Date(midnight - 2000));
  await clockTab.goto(url);
  await clockTab.getByRole("button", { name: "全部", exact: true }).click();
  await clockTab.locator(".mineEntry").filter({ hasText: task.name }).click();
  const flow = clockTab.locator(".deliveryProgress");
  await flow.getByRole("button", { name: "开发准出", exact: true }).click();
  const releaseBox = flow.getByRole("checkbox");
  const confirm = flow.getByRole("button", { name: "确认开发准出" });
  await releaseBox.check();
  const oldRevision = (await api("read")).revision;
  const staleResponse = clockTab.waitForResponse(
    (r) =>
      r.url().endsWith("/api/plan") &&
      r.request().postDataJSON().op === "transition",
  );
  await confirm.click();
  assert.equal((await staleResponse).status(), 409);
  await clockTab.clock.fastForward(4000);
  assert.equal((await api("read")).revision, oldRevision);
  await flow.getByText(/已跨日/).waitFor();
  assert.equal(await releaseBox.isChecked(), false);
  assert.equal(await confirm.isDisabled(), true);
  assert.equal(
    await flow.locator('input[type="date"]').inputValue(),
    add(today(), -1),
  );
  await releaseBox.check();
  assert.equal(await confirm.isEnabled(), true);
  assert.equal(await clockTab.locator(".saveFailure").count(), 0);
  await clockTab.close();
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
  const effort = dialog.getByLabel("实际人日");
  const cdp = await p.context().newCDPSession(p);
  const before = await api("read");
  const writes = [];
  p.on("request", (req) => {
    if (
      req.url().endsWith("/api/plan") &&
      req.postDataJSON()?.op === "logEffort"
    )
      writes.push(req);
  });
  await effort.focus();
  await cdp.send("Input.imeSetComposition", {
    text: "0.65",
    selectionStart: 4,
    selectionEnd: 4,
  });
  await p.keyboard.press("Enter");
  await cdp.send("Input.insertText", { text: "0.65" });
  assert.equal((await api("read")).revision, before.revision);
  assert.equal(writes.length, 0);
  await effort.selectText();
  await effort.pressSequentially("0.751");
  assert.equal(await btn("确认实际投入", dialog).isDisabled(), true);
  await effort.press("Backspace");
  assert.equal(await effort.inputValue(), "0.75");
  await effort.fill("05");
  await effort.press("ArrowLeft");
  await cdp.send("Input.imeSetComposition", {
    text: "，",
    selectionStart: 1,
    selectionEnd: 1,
  });
  assert.equal(await effort.inputValue(), "0，5");
  await cdp.send("Input.insertText", { text: "，" });
  assert.equal(await effort.inputValue(), "0.5");
  assert.equal(await effort.evaluate((el) => el.selectionStart), 2);
  await effort.press("7");
  assert.equal(await effort.inputValue(), "0.75");
  await layout();
  const remote = await api("read");
  remote.data.projects[1].name += "改名";
  const origin = new URL(url).origin;
  const edited = await p.request.post(origin + "/api/plan", {
    headers: { origin, "x-shixu": "1" },
    data: {
      group: "demo",
      op: "save",
      revision: remote.revision,
      data: remote.data,
      dualDelivery: true,
      featureTree: true,
      planning: true,
      resources: true,
      dependencyTree: true,
      phaseDependencies: true,
    },
  });
  assert.equal(edited.status(), 200);
  const keep = btn("已核对，保留输入", dialog);
  await keep.waitFor({ timeout: 15000 });
  assert.equal(await btn("取消输入", dialog).isEnabled(), true);
  await effort.press("Enter");
  assert.equal(writes.length, 0);
  await keep.tap();
  assert.equal(await effort.inputValue(), "0.75");
  await effort.press("Enter");
  await dialog
    .locator(".workLedger > summary")
    .filter({ hasText: "0.75 人日" })
    .waitFor();
  assert.equal((await api("read")).work.ledger[0].days, 0.75);
  assert.equal(writes.length, 1);
  async function transition(name, release = false) {
    await btn(name, dialog).tap();
    if (release) {
      const input = dialog.getByRole("checkbox");
      assert.equal(await input.isChecked(), false);
      await input.check();
    }
    await layout();
    const sent = p.waitForRequest(
      (req) =>
        req.url().endsWith("/api/plan") &&
        req.postDataJSON().op === "transition",
    );
    await btn("确认" + name, dialog).tap();
    assert.equal(
      (await sent).postDataJSON().releasePreviewDay,
      release ? today() : undefined,
    );
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  }
  const observers = [];
  for (const mode of ["default", "manual", "draft"]) {
    const tab = await context.newPage();
    await tab.goto(url);
    await btn("全部", tab).click();
    await tab.locator(".mineEntry").filter({ hasText: task.name }).click();
    const details = tab.getByRole("dialog");
    await details.waitFor();
    if (mode !== "default")
      await details.locator(".workLedger > summary").click();
    const stage = details.getByLabel("投入阶段");
    if (mode === "manual") {
      await stage.selectOption("repair");
      await stage.selectOption("development");
    }
    if (mode === "draft") await details.getByLabel("实际人日").fill("0.65");
    observers.push({ tab, details, mode, stage });
  }
  await transition("开发准出", true);
  for (const { tab, details, mode, stage } of observers) {
    await details.getByText(/工作组已更新/).waitFor({ timeout: 18000 });
    if (mode === "default")
      await details.locator(".workLedger > summary").click();
    assert.equal(
      await stage.inputValue(),
      mode === "default" ? "repair" : "development",
    );
    if (mode === "draft")
      assert.equal(await details.getByLabel("实际人日").inputValue(), "0.65");
    await tab.close();
  }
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
  await btn("关闭详情", dialog).tap();
  await api("progress", {
    revision: (await api("read")).revision,
    task: "et0",
    status: "review",
    remaining: 0,
    note: "申请验收",
  });
  await p.goto(url);
  await btn("全部").tap();
  await p.locator(".mineEntry").filter({ hasText: "设备注册服务" }).tap();
  const note = dialog.getByLabel("反馈说明");
  const priorReview = await api("read");
  const actual = dialog.getByLabel("实际完成日期");
  await actual.fill(add(today(), -1));
  assert.ok(await note.isDisabled());
  assert.ok(await btn("保存反馈", dialog).isDisabled());
  await btn("恢复为今天", dialog).tap();
  assert.equal(await actual.inputValue(), today());
  await note.fill("补充验收说明");
  assert.ok(await actual.isDisabled());
  assert.ok(await btn("确认验收", dialog).isDisabled());
  await note.fill("申请验收");
  assert.ok(await actual.isEnabled());
  assert.equal((await api("read")).revision, priorReview.revision);
  await btn("确认开工", dialog).tap();
  const estimate = dialog.getByLabel("剩余工作量（人日）");
  await estimate.fill("2");
  await btn("申请完成", dialog).tap();
  assert.ok(await btn("保存反馈", dialog).isDisabled());
  assert.equal(await dialog.locator("[data-draft]").count(), 0);
  await btn("确认开工", dialog).tap();
  assert.equal(await estimate.inputValue(), "2");
  await btn("申请完成", dialog).tap();
  assert.equal((await api("read")).revision, priorReview.revision);
  await note.fill("未提交的复测记录");
  const prior = (await api("read")).revision;
  await api("accept", { revision: prior, task: "et0", actual: today() });
  await dialog.getByText(/工作组已更新/).waitFor({ timeout: 18000 });
  await dialog.locator("textarea[readonly]").waitFor();
  assert.equal(await note.inputValue(), "未提交的复测记录");
  assert.equal(await btn("保存反馈", dialog).count(), 0);
  assert.equal(await btn("保留输入继续编辑", dialog).count(), 0);
  await layout();
  await btn("关闭", dialog).tap();
  await p.getByRole("alertdialog").waitFor();
  assert.equal((await api("read")).revision, prior + 1);
  assert.deepEqual(errors, []);
  console.log("320px 触屏实际投入、双阶段流转、长台账分页、重试和版本切换通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
