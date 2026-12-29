import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { owner } from "../../portable/factory.mjs";
import { handle } from "../../src/server/service.ts";
import { sample } from "../../src/domain/sample.ts";
import { integrationPlan } from "../fixtures/coordination.mjs";
import { signIn } from "../session-client.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
assert.equal((await db.one("PRAGMA database_list")).file, "");
const server = makeServer(db);
const realNow = Date.now;
const today = new Date("2026-12-27T03:00:00Z");
Date.now = () => today.getTime();
const errors = [],
  writes = [];
let browser;

async function fixture(data) {
  const options = {
    group: "demo",
    planning: true,
    featureTree: true,
    resources: true,
    dualDelivery: true,
    dependencyTree: true,
  };
  const read = await handle(db, owner, { ...options, op: "read" }, "");
  const { revision } = await read.json();
  const response = await handle(
    db,
    owner,
    {
      ...options,
      op: "save",
      revision,
      data,
    },
    "",
  );
  assert.equal(response.status, 200, (await response.json()).error);
}

try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  async function begin(width, member = "p2") {
    const mobile = width <= 430;
    const page = await browser.newPage({
      viewport: { width, height: width === 320 ? 568 : 800 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (req) => {
      if (!req.url().endsWith("/api/plan")) return;
      const op = req.postDataJSON()?.op;
      if (!["read", "list", "poll"].includes(op)) writes.push(op);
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
    const visible = async (el) => {
      await el.waitFor();
      const top = await dialog.locator("header").boundingBox();
      const bottom = await dialog.locator("footer").boundingBox();
      const box = await el.boundingBox();
      assert.ok(
        box.y >= top.y + top.height - 1 && box.y + box.height <= bottom.y + 1,
        width + "px 首屏不可见 " + JSON.stringify({ top, box, bottom }),
      );
      assert.ok(
        await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
      );
    };
    const shot = async (name) => {
      if (process.env.SHIXU_STAGE === "uxlab")
        await page.screenshot({
          path: "work/coord-" + width + "-" + name + ".png",
        });
    };
    return {
      page,
      dialog,
      visible,
      button,
      press,
      shot,
      smart: button("智能试排"),
    };
  }
  for (const width of [320, 390, 430, 1280]) {
    const { page, dialog, visible, button, press, shot, smart } =
      await begin(width);
    await shot("before");
    const comparison = dialog.getByRole("region", { name: "自动比较" });
    await press(
      dialog.getByRole("checkbox", { name: "登录与鉴权", exact: true }),
    );
    await button("减少延期").waitFor();
    assert.match(await comparison.innerText(), /超载 3 天/);
    await press(button("撤销试排调整"));
    await visible(smart);
    const selected = dialog.locator('.trialRow[data-selected="true"]');
    assert.equal(await selected.count(), 0);
    await press(smart);
    await button("减少延期").waitFor();
    await visible(comparison);
    assert.match(await comparison.innerText(), /比 A 少延 3 工作日，多改 1 项/);
    await shot("compare");
    await press(button("减少延期"));
    await dialog.locator(".trialChoices button").nth(1).waitFor();
    await button("减少延期").waitFor();
    await shot("after");
    const result = dialog.getByRole("region", { name: "试排结果" });
    await visible(result);
    const summary = await result.innerText();
    assert.match(summary, /本人超载\s*4\s*→\s*0\s*天/);
    assert.match(summary, /全组超载\s*\d+\s*→\s*\d+\s*人次/);
    assert.match(summary, /合计延期\s*\d+\s*工作日/);
    assert.match(summary, /登录与鉴权|车控接口定义|设备注册服务|消息推送接入/);
    assert.ok((await selected.count()) > 0);
    await press(button("撤销试排调整"));
    assert.equal(await selected.count(), 4);
    await press(button("撤销试排调整"));
    assert.equal(await selected.count(), 0);
    await press(
      dialog.getByRole("checkbox", { name: "登录与鉴权", exact: true }),
    );
    await dialog.getByLabel("优先保障的任务").selectOption("at1");
    await dialog.getByLabel("优先交期", { exact: true }).fill("2027-01-06");
    await button("优先保障交期").waitFor();
    assert.match(await comparison.innerText(), /缺 .*人日/);
    await press(button("优先保障交期"));
    await dialog.locator(".trialChoices button").nth(1).waitFor();
    assert.equal(await selected.count(), 1);
    assert.match(await selected.innerText(), /登录与鉴权/);
    assert.match(await result.innerText(), /4\s*→\s*3\s*天/);
    await page.close();
    console.log(width + "px 空选智能试排、撤销、限制勾选范围 OK");
  }

  // Simulate a worker that fails once and one superseded by a new selection.
  const asyncCase = await begin(390);
  await asyncCase.page.evaluate(() => {
    let jobs = 0;
    window.Worker = class extends Worker {
      postMessage(...args) {
        jobs++;
        if (jobs === 1) {
          this.dispatchEvent(
            new MessageEvent("message", { data: { error: "failed" } }),
          );
        } else if (jobs === 2) {
          this.pending = true;
          window.held = true;
        } else super.postMessage(...args);
      }
      terminate() {
        if (this.pending) window.discarded = true;
        super.terminate();
      }
    };
  });
  await asyncCase.press(asyncCase.smart);
  await asyncCase.press(asyncCase.button("重新比较"));
  await asyncCase.page.waitForFunction(() => window.held);
  await asyncCase.press(asyncCase.button("清空"));
  await asyncCase.page.waitForFunction(() => window.discarded);
  await asyncCase.press(
    asyncCase.dialog.getByRole("checkbox", { name: "登录与鉴权", exact: true }),
  );
  await asyncCase.button("减少延期").waitFor();
  assert.match(await asyncCase.button("减少延期").innerText(), /超载 3 天/);
  await asyncCase.page.close();
  console.log("异步失败重试、取消过期比较 OK");

  const data = sample();
  data.projects[0].features[0].tasks[2].predecessors = [
    { id: "at1", type: "FF", lag: 4 },
  ];
  await fixture(data);
  const { page, dialog, visible, press, shot, button } = await begin(320);
  await press(
    dialog.getByRole("checkbox", { name: "登录与鉴权", exact: true }),
  );
  const error = dialog.getByRole("alert").filter({ hasText: /未找到/ });
  // A manual checkbox can be well below the fold. Keep the user in the
  // list while they select more work and expose recovery in the fixed footer.
  await error.waitFor();
  const jump = button("查看受阻原因");
  assert.ok(
    await jump.evaluate(
      (el) => el.getBoundingClientRect().bottom <= innerHeight,
    ),
  );
  await press(jump);
  await visible(error);
  await shot("error");
  assert.match(await error.innerText(), /个人中心开发/);
  assert.equal(await dialog.locator(".trialChoices button").count(), 1);
  await press(dialog.getByRole("checkbox", { name: /同时顺延/ }));
  await error.waitFor({ state: "hidden" });
  await press(button("减少延期"));
  await dialog.locator(".trialChoices button").nth(1).waitFor();
  assert.match(await dialog.locator(".impactList").innerText(), /个人中心开发/);
  await page.close();
  const plan = integrationPlan();
  await fixture(plan.data);
  const lab = await begin(390, plan.owner);
  await lab.press(lab.button("选中冲突项"));
  await lab.press(
    lab.dialog.getByRole("checkbox", { name: "整机验收", exact: true }),
  );
  await lab.dialog.getByLabel("优先保障的任务").selectOption(plan.target);
  await lab.dialog.getByLabel("优先交期", { exact: true }).fill(plan.date);
  await lab.button("优先保障交期").waitFor();
  await lab.press(lab.button("比较方案"));
  const trade = lab.dialog.getByRole("region", { name: "自动比较" });
  await lab.visible(trade);
  await lab.shot("eight");
  assert.match(await trade.innerText(), /已选 8 项/);
  assert.match(
    await lab.button("优先保障交期").innerText(),
    /改 3 项 · 延 0 工作日/,
  );
  assert.match(
    await lab.button("减少调整").innerText(),
    /改 2 项 · 延 1 工作日/,
  );
  assert.match(await lab.button("减少调整").innerText(), /缺 0.8 人日/);
  await lab.press(lab.button("减少调整"));
  await lab.dialog.locator(".trialChoices button").nth(1).waitFor();
  assert.equal(
    await lab.dialog.locator('.trialRow[data-selected="true"]').count(),
    2,
  );
  await lab.press(lab.button("撤销试排调整"));
  assert.equal(
    await lab.dialog.locator('.trialRow[data-selected="true"]').count(),
    8,
  );
  await lab.page.close();
  console.log("跨项目八项、三策略对比、保留手动草稿 OK");
  // The manual order can be blocked while the proposed order is valid.
  const unlocked = structuredClone(plan.data);
  delete unlocked.projects[0].rootTasks.find((t) => t.id === "support").locked;
  await fixture(unlocked);
  const locked = integrationPlan();
  const [a, b] = locked.data.projects;
  const assigned = (id, owner, start) => ({
    id,
    name: id,
    owner,
    start,
    rate: 1,
    days: 1,
  });
  a.overheads = [];
  a.rootTasks = [
    assigned("link", "lin", "2027-01-04"),
    assigned("boardtest", "lin", "2027-01-04"),
  ];
  b.rootTasks = [
    {
      ...assigned("verify", "xu", "2027-01-05"),
      locked: true,
      predecessors: [{ id: "boardtest", lag: 0 }],
    },
  ];
  await fixture(locked.data);
  const alt = await begin(390, locked.owner);
  await alt.press(alt.smart);
  await alt.button("减少延期").waitFor();
  assert.equal(await alt.button("比较方案").count(), 1);
  await alt.press(alt.button("减少延期"));
  assert.match(
    await alt.dialog.locator(".coordMetrics").innerText(),
    /1\s*→\s*0\s*天/,
  );
  await alt.page.close();
  delete b.rootTasks[0].locked;
  await fixture(locked.data);
  const duty = integrationPlan();
  duty.data.projects[0].rootTasks = [
    assigned("later", duty.owner, "2027-02-02"),
  ];
  duty.data.projects[1].rootTasks = [];
  duty.data.projects[0].overheads[0].id = "lookafter";
  duty.data.projects[0].overheads[0].days = 12;
  duty.data.projects[1].overheads = [
    { ...duty.data.projects[0].overheads[0], id: "office", name: "公共支持" },
  ];
  await fixture(duty.data);
  const fixed = await begin(390, duty.owner);
  assert.match(
    await fixed.dialog.locator(".coordStart").innerText(),
    /项目人力.*公共投入/,
  );
  assert.equal(await fixed.smart.count(), 0);
  await fixed.page.close();
  console.log("手排受阻但可推荐、纯公共投入冲突指引 OK");
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  console.log("试排受阻、联动恢复、草稿未写入 OK");
} finally {
  Date.now = realNow;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
