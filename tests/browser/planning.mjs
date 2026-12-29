import { checkSlowWrite } from "../slow-write.mjs";
import { handle } from "../../src/server/service.ts";
import { owner } from "../../portable/factory.mjs";
import { sample } from "../../src/domain/sample.ts";
import { signIn } from "../session-client.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
assert.equal((await db.one("PRAGMA database_list")).file, "");
const server = makeServer(db);
const realNow = Date.now;
Date.now = () => Date.parse("2026-12-27T03:00:00Z");
const errors = [];
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  async function page(width) {
    const p = await browser.newPage({
      viewport: {
        width,
        height: width > 650 ? 940 : width === 320 ? 660 : 844,
      },
      isMobile: width <= 430,
      hasTouch: width <= 430,
    });
    p.setDefaultTimeout(3600);
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.log(e.message);
    });
    await p.clock.setFixedTime(new Date("2026-12-27T03:00:00Z"));
    await signIn(p, server);
    await p.goto(url);
    await btn(p, "排期工具").waitFor();
    await p.evaluate(() => document.fonts.ready);
    return p;
  }
  const btn = (p, name) => p.getByRole("button", { name, exact: true });
  const shot = async (p, name) => {
    if (process.env.SHIXU_STAGE === "1")
      await p.screenshot({ path: "work/" + name + ".png" });
  };
  const close = async (p) => {
    const dirty = await p.locator(".trial[data-draft]").count();
    await p.locator("dialog header button").click();
    if (dirty)
      await p
        .getByRole("alertdialog")
        .getByRole("button", { name: "放弃修改" })
        .click();
  };
  const fit = async (p, selector = "dialog[open]") =>
    assert.ok(
      await p
        .locator(selector)
        .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      selector + " 溢出",
    );
  const begin = async (p) => {
    await btn(p, "排期工具").click();
    await p.getByLabel("试排成员").selectOption("p2");
    await btn(p, "开始试排").click();
  };
  const read = async (p) =>
    p.evaluate(async () => {
      const r = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json", "x-shixu": "1" },
        body: JSON.stringify({ op: "read", group: "demo" }),
      });
      return r.json();
    });
  const toggle = (p, name) =>
    p.getByRole("checkbox", { name, exact: true }).click();
  for (const w of [320, 390, 430]) {
    const m = await page(w);
    await fit(m, "html");
    await shot(m, "planHome" + w);
    assert.ok(
      (await m.locator(".projectHeading").boundingBox()).height < 60,
      "项目工具栏单行",
    );
    await btn(m, "排期工具").tap();
    await shot(m, "planHub" + w);
    await fit(m);
    await close(m);
    await begin(m);
    await toggle(m, "登录与鉴权");
    await toggle(m, "车控接口定义");
    await shot(m, "planCompare" + w);
    await fit(m);
    await close(m);
    for (const label of ["打开排期", "查看风险", "查看历史版本"]) {
      await btn(m, "排期工具").tap();
      await btn(m, label).tap();
      await m.locator(".staffing,.riskDialog,.versionDiff").first().waitFor();
      await shot(m, "plan" + label + w);
      await fit(m);
      await close(m);
    }
    await m.close();
  }
  const p = await page(1440);
  const other = await page(1280);
  await begin(p);
  await toggle(p, "登录与鉴权");
  await btn(other, "排期工具").click();
  await btn(other, "查看历史版本").click();
  await other.getByLabel("评审结论").fill("另一位成员确认");
  await btn(other, "保存评审快照").click();
  await btn(p, "重新计算").click();
  assert.ok(
    await p
      .getByRole("checkbox", { name: "登录与鉴权", exact: true })
      .isChecked(),
  );
  await close(p);
  await other.close();
  const original = await read(p);
  await begin(p);
  await toggle(p, "登录与鉴权");
  await close(p);
  assert.equal((await read(p)).revision, original.revision);
  await begin(p);
  await toggle(p, "登录与鉴权");
  await toggle(p, "车控接口定义");
  await p.getByLabel("优先保障的任务").selectOption("at1");
  assert.match(await p.locator(".trial").innerText(), /仍缺 1 人日/);
  await shot(p, "planA");
  await btn(p, "复制方案").click();
  for (const label of [
    "登录与鉴权",
    "车控接口定义",
    "设备注册服务",
    "消息推送接入",
  ])
    await toggle(p, label);
  await shot(p, "planB");
  assert.match(await p.locator(".trial").innerText(), /1\/22/);
  await btn(p, "核对变更 · 2 项").click();
  await p.getByLabel("发布原因").fill("优先保证登录");
  await checkSlowWrite(p, "publish", "发布原因", "确认发布 · 2 项");
  const publish = p.waitForResponse(
    (r) => r.request().postDataJSON()?.op === "publish",
  );
  await btn(p, "确认发布 · 2 项").click();
  const saved = await publish;
  if (!saved.ok()) throw Error((await saved.json()).error);
  const submitted = saved.request().postDataJSON();
  assert.equal(submitted.viewer, owner.id);
  assert.ok(submitted.writeId);
  assert.equal((await saved.json()).confirmedWrite, submitted.writeId);
  assert.equal((await read(p)).revision, original.revision + 1);
  await btn(p, "排期工具").click();
  await btn(p, "查看历史版本").click();
  await p.locator(".versionDiff article").first().waitFor();
  assert.equal(await p.locator(".versionDiff article").count(), 2);
  await shot(p, "planVersions");
  await p.getByLabel("评审结论").fill("同意调整");
  await checkSlowWrite(p, "snapshot", "评审结论", "保存评审快照");
  const snapshot = p.waitForRequest((r) => r.postDataJSON()?.op === "snapshot");
  await btn(p, "保存评审快照").click();
  const review = (await snapshot).postDataJSON();
  assert.equal(review.viewer, owner.id);
  assert.ok(review.writeId && review.writeId !== submitted.writeId);
  await p.locator("dialog").waitFor({ state: "hidden" });
  console.log("A/B comparison, cancel, publish, snapshot OK");
  await btn(p, "特性树").click();
  const edit = (id) =>
    p.locator('[data-tree-id="' + id + '"] .childName').click();
  const save = async () => {
    await btn(p.locator("dialog"), "保存").click();
    await p.locator("dialog").waitFor({ state: "hidden" });
  };
  await edit("dt0");
  await btn(p, "依赖").click();
  await p.getByLabel("添加前置项").selectOption("at1");
  await shot(p, "planDependency");
  await save();
  await edit("at1");
  await btn(p, "依赖").click();
  assert.equal(
    (await read(p)).data.projects[0].features
      .flatMap((f) => f.tasks)
      .find((t) => t.id === "dt0").predecessors[0].id,
    "at1",
  );
  assert.ok(
    await p
      .getByLabel("添加前置项")
      .locator('option[value="dt0"]')
      .evaluate((el) => el.disabled),
  );
  await close(p);
  await btn(p, "排期工具").click();
  await btn(p, "查看风险").click();
  await p.getByLabel("联动范围").selectOption("at1");
  await p.getByLabel("顺延（工作日）").fill("3");
  await shot(p, "planRisk");
  p.once("dialog", (d) => d.accept());
  await p.locator("dialog footer button.primary").click();
  await p.locator("dialog").waitFor({ state: "hidden" });
  console.log("dependency cycle and cascade OK");
  await btn(p, "排期工具").click();
  await btn(p, "打开排期").click();
  await p
    .getByRole("button", { name: /预览最晚开工/ })
    .first()
    .click();
  await shot(p, "planStaff");
  await btn(p, "确认应用到草稿").first().click();
  await save();
  await btn(p, "人力管理").click();
  await btn(p, "人力负荷").click();
  await btn(p, "人员时间轴").click();
  await p.locator("button.memberCell").first().click();
  await p.locator(".staffLane").first().waitFor();
  await shot(p, "planWorkload");
  // Preserve the original single-stage version. Set a newer dual-stage
  // baseline and then slip its schedule without changing that commitment.
  const data = sample();
  const project = data.projects[0],
    login = project.features[0].tasks[1];
  login.delivery = {
    repair: 1,
    testDays: 2,
    unit: "work",
    strategy: "parallel",
  };
  let revision = (await read(p)).revision;
  async function commit() {
    const response = await handle(
      db,
      owner,
      {
        op: "save",
        group: "demo",
        revision,
        data,
        dualDelivery: true,
        featureTree: true,
        planning: true,
        resources: true,
        dependencyTree: true,
      },
      "",
    );
    const result = await response.json();
    assert.equal(response.status, 200, result.error);
    revision = result.revision;
    return result;
  }
  await commit();
  const approved = revision;
  project.review = { original: 1, baseline: approved };
  login.start = "2027-01-12";
  const live = await commit();
  const { due, release } = live.baselines.alpha.approved.nodes.at1;
  assert.ok(release && due && due !== "2027-01-11");
  for (const width of [320, 1280]) {
    const client = await page(width);
    await begin(client);
    await toggle(client, "登录与鉴权");
    await toggle(client, "车控接口定义");
    assert.ok(await btn(client, "优先保障交期").isEnabled());
    await btn(client, "优先保障交期").click();
    const content = await client.locator(".trialRows").innerText();
    assert.ok(content.includes("批准 V" + approved + " · 准出基线 " + release));
    assert.ok(content.includes("批准 V" + approved + " · 交付基线 " + due));
    await client.getByLabel("优先保障的任务").selectOption("at1");
    const field = client.getByLabel("优先交期");
    assert.equal(await field.inputValue(), due);
    await field.fill("2027-01-27");
    assert.equal(await field.inputValue(), "2027-01-27");
    await btn(client, "恢复默认日期").click();
    assert.equal(await field.inputValue(), due);
    await fit(client);
    await close(client);
    await btn(client, "排期工具").click();
    await client.getByLabel("待安排任务").selectOption("at1");
    await btn(client, "打开排期").click();
    assert.equal(await client.getByLabel("目标交期").inputValue(), due);
    const guard = client.getByLabel(/兼顾开发准出/);
    assert.ok(await guard.isChecked());
    await guard.uncheck();
    assert.equal(await guard.isChecked(), false);
    await fit(client);
    await close(client);
    await btn(client, "排期工具").click();
    await btn(client, "查看风险").click();
    await client.locator(".riskDialog").waitFor();
    assert.ok(
      (await client.locator(".riskDialog").innerText()).includes(
        "批准 V" + approved + " · 准出基线 " + release,
      ),
    );
    await fit(client);
    assert.equal((await read(client)).revision, revision);
    await client.close();
  }
  console.log(
    "手机和桌面统一批准基线，手动目标、双节点风险、试排及倒排预览不改计划",
  );
  const twins = ["设计甲", "设计乙"].map((name, i) => ({
    id: "draft" + i,
    name,
    start: "",
    owner: "p0",
    days: 7,
    rate: 1,
    delivery: {
      strategy: "custom",
      repair: 1,
      profile: [0.25, 0.75],
      testDays: 3,
      unit: "work",
    },
  }));
  (project.rootTasks ??= []).push(...twins);
  await commit();
  twins.forEach((task, i) => {
    task.name = "合并评审";
    task.rate = i ? 0.6 : 0.4;
    if (i) {
      task.delivery.strategy = "after";
      delete task.delivery.profile;
    } else task.delivery.profile.reverse();
  });
  await commit();
  for (const width of [320, 1280]) {
    const client = await page(width);
    await btn(client, "排期工具").click();
    await btn(client, "查看历史版本").click();
    const changes = client.locator(".versionDiff article");
    await changes.first().waitFor();
    const rows = await changes.allInnerTexts();
    for (const [i, t] of twins.entries()) {
      const row = rows.find((text) => text.includes("编号 " + t.id));
      assert.ok(row?.includes(i ? "设计乙" : "设计甲"));
      assert.ok(row.includes(project.name + " / 合并评审"));
      assert.ok(row.includes("1 人日/工作日"));
      assert.ok(row.includes(t.rate + " 人日/工作日"));
      assert.ok(row.includes("自定义修复"));
      assert.ok(row.includes(i ? "测试后集中修复" : "0.25 → 0.75"));
    }
    await fit(client);
    await client.close();
  }
  assert.deepEqual(errors, []);
  console.log(
    "staffing, reverse scheduling, member timeline and phone widths OK",
  );
} finally {
  Date.now = realNow;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
