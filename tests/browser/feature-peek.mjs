import { signIn, adminCookie } from "../session-client.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
assert.equal((await db.one("PRAGMA database_list")).file, "");
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  // Only this separate client can prepare the fixture or simulate a colleague.
  async function api(op, body = {}) {
    const response = await fetch(url + "/api/plan", {
      method: "POST",
      headers: { origin: url, cookie: await adminCookie(server), "content-type": "application/json", "x-shixu": "1" },
      body: JSON.stringify({
        op,
        group: "demo",
        planning: true,
        featureTree: true,
        dependencyTree: true,
        ...body,
      }),
    });
    const result = await response.json();
    assert.ok(response.ok, result.error);
    return result;
  }
  const { revision, data } = await api("read");
  const devices = data.projects.find((p) => p.id === "beta").features[0];
  const controls = data.projects
    .find((p) => p.id === "alpha")
    .features.find((f) => f.id === "d");
  devices.tasks[0].start = "2027-01-07";
  devices.tasks[0].profile = [0, 0];
  devices.predecessors = [{ id: "at0", type: "FS", lag: 1 }];
  controls.predecessors = [{ id: devices.id, type: "SS", lag: 0 }];
  const initial = await api("save", {
    revision,
    data,
    action: "跨项目依赖样例",
  });

  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const errors = [];
  const writes = [];
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const view = (scope, path) => button(scope, "查看特性 · " + path);
  const devicePath = "车联服务平台 / 设备管理";
  const childPath = devicePath + " / 设备注册服务";
  const sourcePath = "智能座舱 2.0 / 用户与账号 / 账号体系设计";
  async function openTree(mobile) {
    const page = await browser.newPage({
      viewport: mobile
        ? { width: 320, height: 760 }
        : { width: 1280, height: 720 },
      hasTouch: mobile,
      isMobile: mobile,
    });
    page.setDefaultTimeout(5000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (req) => {
      if (!req.url().endsWith("/api/plan")) return;
      const op = req.postDataJSON()?.op;
      if (!["list", "read", "poll"].includes(op)) writes.push(op);
    });
    await signIn(page, server);
    await page.goto(url + "/?group=demo&project=alpha&view=tree");
    await page.locator('[data-tree-id="at0"] .childName').waitFor();
    const editor = page.locator("dialog[open]").first();
    const peek = page.locator("dialog[open]:has(.featurePeek)").last();
    const openTask = async (id) => {
      const row = page.locator('[data-tree-id="' + id + '"] .childName');
      if (mobile) {
        await row.tap();
        await button(editor, "依赖").tap();
      } else {
        await row.click();
        await button(editor, "依赖").click();
      }
    };
    return { page, editor, peek, openTask };
  }

  // The same target appears on a descendant as inherited, and on its
  // predecessor as downstream. Opening either must leave the rule untouched.
  const phone = await openTree(true);
  for (const id of ["dt0", "at0"]) {
    await phone.openTask(id);
    if (id === "at0") await phone.editor.locator(".relInherited summary").tap();
    const link = view(phone.editor, devicePath);
    await link.tap();
    await phone.peek.waitFor();
    assert.match(await phone.peek.innerText(), /车联服务平台/);
    assert.ok(
      await phone.peek.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    if (id === "dt0") {
      const related = view(phone.peek, sourcePath);
      await related.evaluate((el) => el.scrollIntoView({ block: "center" }));
      const start = await phone.peek.evaluate((d) => d.scrollTop);
      assert.ok(start > 0);
      await related.tap();
      await phone.peek.getByRole("button", { name: /上一个/ }).tap();
      await related.waitFor();
      assert.ok(
        Math.abs((await phone.peek.evaluate((d) => d.scrollTop)) - start) < 3,
        "上一个应恢复详情位置",
      );
      assert.ok(await related.evaluate((b) => document.activeElement === b));
      await button(phone.peek, "返回原位置").tap();
    } else await phone.page.keyboard.press("Escape");
    await phone.peek.waitFor({ state: "hidden" });
    await link.waitFor();
    await button(phone.editor, "关闭").tap();
    await phone.editor.waitFor({ state: "hidden" });
  }
  await phone.page.close();

  // This direct dependency exists only in the editor. Keep a non-default
  // scroll position and a typed picker filter so remounts cannot pass silently.
  const { page, editor, peek, openTask } = await openTree(false);
  const originalUrl = page.url();
  await openTask("at2");
  const name = editor.locator('input[maxlength="80"]').first();
  const type = editor.getByLabel("设备管理依赖类型");
  const lag = editor.getByLabel("设备管理间隔工作日");
  const search = editor.getByLabel("搜索前置项");
  await name.fill("尚未保存的个人中心");
  await editor.getByLabel("添加前置项").selectOption("e");
  await type.selectOption("FF");
  await lag.fill("3");
  await button(editor, "按树多选").click();
  await search.fill("地图");
  const link = view(editor.locator(".relEdge"), devicePath);
  await link.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await link.focus();
  const initialY = (await link.boundingBox()).y;
  const checkReturn = async (y, expectedLag = "3") => {
    await peek.waitFor({ state: "hidden" });
    await link.and(page.locator(":focus")).waitFor();
    assert.ok(Math.abs((await link.boundingBox()).y - y) < 4);
    assert.equal(page.url(), originalUrl);
    assert.equal(await name.inputValue(), "尚未保存的个人中心");
    assert.equal(await type.inputValue(), "FF");
    assert.equal(await lag.inputValue(), expectedLag);
    assert.equal(await search.inputValue(), "地图");
  };
  await page.keyboard.press("Enter");
  await peek.waitFor();
  const summary = await peek.innerText();
  for (const text of ["车联服务平台", "设备管理", "周宁", "张明", "2027-01-22"])
    assert.ok(summary.includes(text), text);
  assert.match(summary, /完成后开始.*间隔 1 工作日/);
  assert.match(summary, /只读/);
  assert.doesNotMatch(summary, /尚未保存的个人中心/);
  assert.equal(
    await peek.locator("input:enabled,select:enabled,textarea:enabled").count(),
    0,
  );
  assert.equal(await peek.getByRole("button", { name: /保存/ }).count(), 0);
  await view(peek, sourcePath).click();
  await peek.getByText(/林晓/).first().waitFor();
  await button(peek, "返回原位置").click();
  await checkReturn(initialY);

  await lag.fill("");
  // Validation changes the form height. Compare with the position just before each visit.
  const emptyY = (await link.boundingBox()).y;
  await link.click();
  await peek.waitFor();
  await button(peek, "返回原位置").click();
  await checkReturn(emptyY, "");
  await lag.fill("3");
  const openChild = async () => {
    const y = (await link.boundingBox()).y;
    await link.click();
    await view(peek, childPath).click();
    await peek
      .getByRole("heading", { name: "设备注册服务", exact: true })
      .waitFor();
    const child = await peek.innerText();
    for (const text of ["设备注册服务", "周宁", "2027-01-11", "2027-01-18"])
      assert.ok(child.includes(text), text);
    assert.match(child, /2027-01-07 至 2027-01-18/);
    assert.match(child, /继承自「设备管理」/);
    return y;
  };
  const childY = await openChild();
  await button(peek, "返回原位置").click();
  await checkReturn(childY);
  assert.equal((await api("read")).revision, initial.revision);

  // The remote update removes the inspected leaf, keeping the draft's
  // selected parent valid. Stale scheduling data must disappear.
  const deletedY = await openChild();
  devices.tasks = devices.tasks.filter((t) => t.id !== "et0");
  const removed = await api("save", {
    data,
    revision: initial.revision,
    action: "同事删除设备注册服务",
  });
  await peek
    .getByText(/删除|移除|不存在|不可用/)
    .first()
    .waitFor();
  assert.doesNotMatch(await peek.innerText(), /周宁|2027-01-11/);
  await button(peek, "返回原位置").click();
  await checkReturn(deletedY);
  assert.equal((await api("read")).revision, removed.revision);
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log(
    "Feature details, navigation, draft, focus and remote deletion OK",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
