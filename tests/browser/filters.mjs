import { handle } from "../../src/server/service.ts";
import { owner } from "../../portable/factory.mjs";
import { signIn } from "../session-client.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { analyze } from "../../src/domain/plan.ts";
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
  for (const width of [320, 1280]) {
    const mobile = width === 320;
    const p = await browser.newPage({
      viewport: { width, height: mobile ? 680 : 850 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(4500);
    await signIn(p, server);
    const { data, revision } = await (
      await handle(db, owner, { op: "read" }, "")
    ).json();
    const t = data.projects[0].features[0].tasks[1];
    if (!t.actual) {
      t.actual = "2026-12-25";
      data.people.find((member) => member.id === "p3").name = "未指派";
      const result = await handle(
        db,
        owner,
        {
          op: "save",
          group: "demo",
          revision,
          data,
          action: "登记实际完成",
          featureTree: true,
          resources: true,
          dependencyTree: true,
        },
        "",
      );
      assert.equal(result.status, 200, (await result.json()).error);
      assert.ok(
        await db.one(
          "SELECT 1 FROM plan_versions WHERE revision=?",
          revision + 1,
        ),
      );
    }
    const model = analyze(data);
    const conflicts = [...model.items.values()].filter(
      (i) => i.project.id === "alpha" && model.errors.has(i.task.id),
    ).length;
    const btn = (name, where = p) =>
      where.getByRole("button", { name, exact: true });
    const hit = async (name) => (mobile ? btn(name).tap() : btn(name).click());
    const dialog = p.getByRole("dialog", { name: "筛选特性" });
    const pick = async (name) =>
      mobile ? btn(name, dialog).tap() : btn(name, dialog).click();
    const row = (id) => p.locator('[data-rel-row="' + id + '"]');
    const fit = async (locator) =>
      assert.ok(
        await locator.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
    await p.goto(url);
    await row("at1").waitFor();
    assert.equal(await row("at1").locator(".risky").count(), 0);
    assert.match(await row("at1").innerText(), /已完成/);
    const risk = p.locator(".toolbar .warning");
    if (conflicts) {
      assert.equal(await risk.locator("b").innerText(), conflicts + " 项");
      assert.equal(await risk.getAttribute("aria-label"), "本项目冲突 " + conflicts + " 项");
      await risk.click();
      await p.locator("dialog .conflict").first().waitFor();
      assert.doesNotMatch(await p.locator("dialog").innerText(), /登录与鉴权/);
      await hit("关闭");
    } else assert.equal(await risk.count(), 0);
    await hit("筛选");
    await btn("未指派", dialog).waitFor();
    await btn("未指派 · 编号 p3", dialog).waitFor();
    await pick("周宁");
    await pick("陈宇");
    await pick("已排期");
    await pick("未完成");
    await fit(dialog);
    if (process.env.FACET_SCREEN) await p.waitForTimeout(350);
    if (process.env.FACET_SCREEN)
      await p.screenshot({
        path: "work/facet-release/filter" + width + ".png",
      });
    await pick("完成筛选");
    await fit(p.locator(".sheet"));
    assert.equal(await row("at1").count(), 0);
    assert.equal(await p.locator(".row.child").count(), 3);
    await hit("特性树");
    assert.equal(await p.locator(".row.child").count(), 3);
    await hit("筛选");
    await pick("清除完成情况");
    await pick("已完成");
    await pick("完成筛选");
    await row("at1").waitFor();
    assert.equal(await p.locator(".row.child").count(), 1);
    assert.equal(await row("at1").getByText("查看冲突").count(), 0);
    await hit("筛选");
    await pick("人力冲突");
    await pick("完成筛选");
    assert.equal(await p.locator(".row.child").count(), 0);
    assert.match(await p.locator(".noRows").innerText(), /暂无匹配的特性/);
    assert.match(
      await p.locator(".filterSummary strong").innerText(),
      /^0 \/ 15 项/,
    );
    await hit("移除风险与保护 · 人力冲突");
    await row("at1").waitFor();
    await hit("清空");
    await hit("项目人力");
    assert.equal(
      await p.locator(".demandMetrics>div:last-child strong").innerText(),
      conflicts + " 项",
    );
    assert.deepEqual(errors, []);
    await p.close();
    console.log(
      width + "px 组合筛选、清空、视图切换、已完成冲突隐藏和项目统计通过",
    );
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
