import { signIn } from "../session-client.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const errors = [];
  const writes = [];
  for (const width of [390, 1280]) {
    const phone = width === 390;
    const page = await browser.newPage({
      viewport: { width, height: 760 },
      isMobile: phone,
      hasTouch: phone,
    });
    page.setDefaultTimeout(4500);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (!r.url().endsWith("/api/plan")) return;
      const op = r.postDataJSON()?.op;
      if (!["read", "poll", "list"].includes(op)) writes.push(op);
    });
    await signIn(page, server);
    await page.goto(
      "http://127.0.0.1:" +
        server.address().port +
        "/?group=demo&project=alpha&view=tree",
    );
    const row = page.locator('[data-tree-id="at0"] .childName');
    const dlg = page.locator("dialog[open]").first();
    const btn = (name) => dlg.getByRole("button", { name, exact: true });
    const enter = async (el) => {
      if (phone) await el.tap();
      else await el.press("Enter");
    };
    const tab = async (name) => {
      await enter(btn(name));
      await dlg
        .locator('.taskTabs [aria-pressed="true"]')
        .filter({ hasText: name })
        .waitFor();
    };
    await enter(row);
    const search = dlg.getByLabel("搜索前置项");
    const project = dlg.getByLabel("筛选依赖项目");
    const from = dlg.getByLabel("起算日");
    const target = dlg.getByLabel("目标交期");
    const continuous = dlg.getByLabel(/连续投入/);
    const skill = dlg.getByLabel("技能名称");
    const level = dlg.getByLabel("新增技能等级");
    await tab("依赖");
    await enter(btn("按树多选"));
    await project.selectOption("beta");
    await enter(btn("折叠设备管理"));
    await search.fill("设备");
    await tab("人选与倒排");
    await from.fill("2027-01-08");
    await target.fill("2027-01-28");
    await continuous.check();
    await skill.fill("待添加的技能");
    await level.selectOption("4");
    await tab("投入排期");
    await tab("依赖");
    const dependencyValues = (await search.count())
      ? [await search.inputValue(), await project.inputValue()]
      : [];
    if (dependencyValues.length) {
      await search.fill("");
      assert.ok(await btn("展开设备管理").isVisible(), "筛选树折叠状态丢失");
    }
    await tab("人选与倒排");
    const values = {
      dependencyValues,
      staffing: [
        await from.inputValue(),
        await target.inputValue(),
        await continuous.isChecked(),
        await skill.inputValue(),
        await level.inputValue(),
      ],
    };
    assert.deepEqual(values, {
      dependencyValues: ["设备", "beta"],
      staffing: ["2027-01-08", "2027-01-28", true, "待添加的技能", "4"],
    });
    // Trial inputs are local. An out-of-range trial date on an inactive
    // panel must not make the task form impossible to submit.
    await target.fill("1999-12-30");
    await tab("投入排期");
    assert.equal(
      await dlg.locator("form").evaluate((form) => form.checkValidity()),
      true,
    );
    await enter(btn("关闭"));
    await enter(row);
    await tab("依赖");
    assert.ok(await btn("按树多选").isVisible());
    await tab("人选与倒排");
    assert.equal(await skill.inputValue(), "");
    assert.equal(await continuous.isChecked(), false);
    await page.close();
    console.log(width + "px 依赖筛选、技能与倒排试算跨页签保留，关闭后清空 OK");
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
