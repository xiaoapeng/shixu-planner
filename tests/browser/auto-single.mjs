import { once } from "node:events";
import assert from "node:assert/strict";
import { signIn } from "../session-client.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
const original = Date.now;
Date.now = () => Date.parse("2026-12-27T03:00:00Z");
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url =
    "http://127.0.0.1:" +
    server.address().port +
    "/?group=demo&project=alpha&view=tree";
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const errors = [];
  for (const width of [320, 1280]) {
    const mobile = width === 320;
    const page = await browser.newPage({
      viewport: { width, height: mobile ? 690 : 890 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.setDefaultTimeout(4200);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date(Date.now()));
    await signIn(page, server);
    await page.goto(url);
    const enter = (el) => (mobile ? el.tap() : el.click());
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const read = async () => {
      const row = await db.one(
        "select revision,data from teams where id='demo'",
      );
      return {
        revision: row.revision,
        task: JSON.parse(row.data).projects[0].features[3].tasks[1],
      };
    };
    await page.locator('[data-tree-id="dt1"] .childName').waitFor();
    const before = await read();
    assert.equal(before.task.start, "");
    const open = () => enter(page.locator('[data-tree-id="dt1"] .childName'));
    await open();
    await enter(btn("依赖"));
    const select = page.getByLabel("添加前置项");
    await select.selectOption("dt2");
    await enter(btn("自动排期"));
    const box = page.locator(".autoDates");
    await box.waitFor();
    assert.match(await box.innerText(), /车控功能验收/);
    assert.equal(await btn("应用日期到草稿").count(), 0);
    await enter(btn("检查前置依赖"));
    await enter(page.getByRole("button", { name: /移除前置项.*车控功能验收/ }));
    await select.selectOption("dt0");
    await enter(btn("按依赖自动排期"));
    await box.waitFor();
    assert.match(await box.innerText(), /车控接口定义/);
    assert.match(await box.innerText(), /2027-01-18/);
    assert.match(await box.innerText(), /2027-01-22/);
    const shot = async (name) => {
      if (process.env.SHIXU_STAGE === "autoslot")
        await page.screenshot({
          path: "work/autoslot-release/" + name + width + ".png",
        });
    };
    await shot("auto");
    const dlg = page.locator("dialog[open]").first();
    assert.ok(await dlg.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
    assert.ok(
      await box.evaluate(
        (e) =>
          e.getBoundingClientRect().top >= 0 &&
          e.getBoundingClientRect().top < innerHeight,
      ),
    );
    await page.getByLabel("最早开始日期").fill("2027-01-20");
    assert.match(await box.innerText(), /2027-01-26/);
    await page.getByLabel("最早开始日期").fill("2027-01-04");
    await enter(btn("应用日期到草稿"));
    assert.match(await box.innerText(), /已应用/);
    assert.ok(
      await btn("采用推荐人选和日期").isVisible(),
      "仅排日期后仍可选人",
    );
    await enter(btn("投入排期"));
    assert.equal(await dlg.getByLabel("开始日期").inputValue(), "2027-01-18");
    assert.equal(await dlg.getByLabel("负责人").inputValue(), "");
    assert.deepEqual(await read(), before);
    await enter(btn("保存"));
    await dlg.waitFor({ state: "hidden" });
    const saved = await read();
    assert.equal(saved.revision, before.revision + 1);
    assert.equal(saved.task.owner, "");
    assert.equal(saved.task.start, "2027-01-18");
    assert.equal(saved.task.predecessors[0].id, "dt0");
    assert.equal(saved.task.days, 5);
    await enter(btn("撤销"));
    await page
      .getByRole("button", { name: "重做", exact: true })
      .first()
      .waitFor();
    assert.deepEqual((await read()).task, before.task);
    await open();
    await enter(btn("自动排期"));
    await page.getByLabel("最早开始日期").fill("2026-12-28");
    await enter(btn("采用推荐人选和日期"));
    await enter(btn("投入排期"));
    assert.ok(await dlg.getByLabel("负责人").inputValue());
    assert.ok((await dlg.getByLabel("开始日期").inputValue()) >= "2027-01-04");
    assert.deepEqual((await read()).task, before.task);
    if (!mobile) {
      // Preserve a two-stage baseline before clearing the current start.
      const data = JSON.parse(
        (await db.one("select data from teams where id='demo'")).data,
      );
      const project = data.projects[0],
        task = project.features[3].tasks[1];
      const save = async () => {
        const origin = new URL(url).origin;
        const r = await page.request.post(origin + "/api/plan", {
          headers: { origin, "x-shixu": "1" },
          data: {
            op: "save",
            group: "demo",
            action: "单项试算样例",
            revision: (await read()).revision,
            data,
            planning: true,
            resources: true,
            featureTree: true,
            dependencyTree: true,
            dualDelivery: true,
            phaseDependencies: true,
          },
        });
        assert.ok(r.ok(), await r.text());
        return (await r.json()).revision;
      };
      task.start = "2027-01-04";
      task.delivery = {
        repair: 1,
        testDays: 2,
        unit: "work",
        strategy: "parallel",
      };
      const baseline = await save();
      project.review = { original: baseline, baseline };
      task.start = "";
      task.predecessors = [{ id: "dt0", lag: 0 }];
      await save();
      const check = await browser.newPage();
      await check.clock.setFixedTime(new Date(Date.now()));
      await signIn(check, server);
      await check.goto(url);
      await check.locator('[data-tree-id="dt1"] .childName').click();
      await check
        .getByRole("button", { name: "自动排期", exact: true })
        .click();
      const comparison = await check.locator(".autoDates").innerText();
      assert.match(comparison, /准出基线/);
      assert.match(comparison, /交付基线/);
      await check.close();
    }
    await page.close();
    console.log(
      width + "px 草稿依赖、受阻提示、仅排日期、保留未指派、撤销及推荐人选通过",
    );
  }
  assert.deepEqual(errors, []);
} finally {
  Date.now = original;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
