import { signIn } from "../session-client.mjs";
import { touchTimeline } from "./touch.mjs";
import { mobileLayout } from "./mobile-layout.mjs";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
import { startUnified } from "../../portable/unified.mjs";
import { testConfig } from "../unified-fixture.mjs";
import { makeServer } from "../../portable/server.mjs";
import { mobileServers } from "../../portable/mobile.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "sx-verify-"));
const file = join(dir, "isolated.sqlite");
const db = connect(file);
let unified, other, phone, server;
const errors = [];
let browser;
const listen = async (s, port = 0) => {
  s.listen(port, "127.0.0.1");
  await once(s, "listening");
};
try {
  if (process.argv.includes("--unified")) {
    unified = await startUnified(db, testConfig());
    server = unified.desktop;
    phone = { mobile: "https://127.0.0.1:" + unified.phone.address().port };
  } else {
    other = connect(file);
    server = makeServer(db);
    phone = mobileServers(other, "127.0.0.1", 19789, 19790);
    await listen(server);
    await listen(phone.phone, 19789);
    await listen(phone.control, 19790);
  }
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 920 },
  });
  const mobile = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  async function page(c = ctx) {
    const p = await c.newPage();
    p.setDefaultTimeout(4500);
    p.on("pageerror", (e) => errors.push(e.stack));
    return p;
  }
  const a = await page(),
    b = await page(),
    m = await page(mobile);
  const btn = (p, name) => p.getByRole("button", { name, exact: true });
  const dialog = (p) => p.locator("dialog[open]");
  const openTask = async (p) => {
    await p.locator("button.childName").first().click();
    await dialog(p).waitFor();
  };
  const name = (p) => p.locator('dialog input[maxlength="80"]').first();
  const save = async (p) => {
    await btn(dialog(p), "保存").click();
    await dialog(p).waitFor({ state: "hidden" });
  };
  const api = async (p, op, body = {}) =>
    p.evaluate(
      async ({ op, body }) => {
        const r = await fetch("/api/plan", {
          method: "POST",
          headers: { "content-type": "application/json", "x-shixu": "1" },
          body: JSON.stringify({ op, group: "demo", ...body }),
        });
        if (!r.ok) throw Error(op + " " + r.status);
        return r.json();
      },
      { op, body },
    );
  const live = (p) =>
    p
      .locator(".synced")
      .filter({ hasText: "实时同步" })
      .waitFor({ state: "attached" });
  await signIn(a, server);
  await a.goto(url);
  await live(a);
  await b.goto(url);
  await live(b);
  console.log("desktop SSE connected");
  const pw = crypto.randomUUID();
  const { code } = await api(a, "invite", { revision: 1 });
  await m.goto(phone.mobile + "/register");
  await m.locator("[name=name]").fill("测试成员");
  await m.locator("[name=password]").fill(pw);
  await m.locator("[name=code]").fill(code);
  await btn(m, "注册并加入工作组").click();
  await live(m);
  await m.locator(".top .user").click();
  const opened = m.waitForEvent("popup");
  await dialog(m).getByRole("link", { name: "项目说明（README）" }).click();
  const docs = await opened;
  await docs.waitForURL("**/assets/readme.html");
  await docs.locator("main img").nth(1).waitFor();
  assert.ok(
    await docs.evaluate(() =>
      [...document.images].every((img) => img.naturalWidth > 0),
    ),
  );
  const fitsScreen = (p) =>
    p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert.ok(await fitsScreen(docs));
  await docs.getByRole("link", { name: "产品路线图", exact: true }).click();
  await docs.waitForURL("**/assets/roadmap.html");
  await docs.getByRole("heading", { name: "时序产品路线图" }).waitFor();
  assert.ok(await fitsScreen(docs));
  await docs.getByRole("link", { name: "六款开源排期工具对比" }).click();
  await docs.waitForURL("**/assets/open-source-comparison.html");
  assert.ok(await fitsScreen(docs));
  await docs.getByRole("link", { name: "时序文档", exact: true }).click();
  await docs.getByRole("link", { name: "试排一次跨项目冲突" }).click();
  await docs.locator("h2:target").waitFor();
  await docs.getByRole("link", { name: "使用指南" }).click();
  await docs.getByRole("heading", { name: "时序上手指南" }).waitFor();
  assert.ok(await fitsScreen(docs));
  await docs.close();
  await m.keyboard.press("Escape");
  await dialog(m).waitFor({ state: "hidden" });
  const guest = await browser.newPage({
    ignoreHTTPSErrors: true,
    viewport: { width: 320, height: 690 },
  });
  const denied = await guest.request.get(phone.mobile + "/assets/readme.html");
  assert.equal(denied.status(), 403);
  await guest.goto(phone.mobile + "/?docs=readme");
  await guest.locator("[name=name]").fill("测试成员");
  await guest.locator("[name=password]").fill(pw);
  await btn(guest, "登录").click();
  await guest.waitForURL("**/assets/readme.html", { timeout: 5000 });
  assert.ok(await fitsScreen(guest));
  await guest.context().close();
  console.log("mobile README, links, screenshots and login redirect OK");
  await openTask(m);
  await dialog(m).getByText("特性描述", { exact: true }).tap();
  await dialog(m).getByText("特性描述 · 只读", { exact: true }).waitFor();
  assert.equal(
    await m
      .locator(".mdEditor textarea, .mdEditor [contenteditable=true]")
      .count(),
    0,
  );
  await btn(m, "返回表单").tap();
  await dialog(m).locator("header button").tap();
  const read = await api(a, "read");
  const member = read.members.find((x) => x.name === "测试成员");
  await api(a, "grant", {
    id: member.id,
    revision: read.revision,
    projects: ["alpha"],
    manager: false,
  });
  await btn(m, "新建特性").waitFor({ state: "attached" });
  await m
    .locator("small")
    .filter({ hasText: /^只读$/ })
    .waitFor({ state: "detached" });
  console.log("mobile registered and grant delivered");
  const linkSnapshot = await api(a, "read");
  const updateLinks = (data, revision) =>
    api(a, "save", {
      planning: true,
      featureTree: true,
      dependencyTree: true,
      revision,
      data,
      action: "调整依赖测试",
    });
  const linkedData = structuredClone(linkSnapshot.data);
  const account = linkedData.projects[0].features.find((f) => f.id === "a");
  account.predecessors = [{ id: "e", type: "SF", lag: 0 }];
  account.milestoneId = "alpham2";
  linkedData.projects[2].features[0].predecessors = [
    { id: "a", type: "SS", lag: 0 },
  ];
  const linked = await updateLinks(linkedData, linkSnapshot.revision);
  await openTask(m);
  await btn(m, "依赖").tap();
  const linkedDialog = m
    .locator("dialog[open]")
    .filter({ has: m.locator(".relatedEditor") });
  await m.getByRole("button", { name: /在「用户与账号」修改.*版本发布/ }).tap();
  await linkedDialog.locator(".relFocused select").waitFor();
  await btn(linkedDialog, "返回").tap();
  await m.locator(".relInherited summary").tap();
  await m.getByRole("button", { name: /在「互联应用」查看/ }).tap();
  assert.equal(await btn(linkedDialog, "保存并返回").count(), 0);
  assert.ok(await linkedDialog.getByLabel("用户与账号依赖类型").isDisabled());
  await btn(linkedDialog, "返回").tap();
  await m.getByRole("button", { name: /在「用户与账号」修改.*设备管理/ }).tap();
  const lag = linkedDialog.getByLabel("设备管理间隔工作日");
  await lag.fill("2");
  account.predecessors[0].lag = 1;
  const newer = await updateLinks(linkedData, linked.revision);
  await linkedDialog.getByText(/同一项存在不同修改/).waitFor();
  assert.ok(await btn(linkedDialog, "保存并返回").isDisabled());
  await btn(linkedDialog, "依赖与里程碑 · 采用最新值").tap();
  assert.equal(await lag.inputValue(), "1");
  await btn(linkedDialog, "返回").tap();
  await dialog(m).locator("header button").tap();
  await updateLinks(linkSnapshot.data, newer.revision);
  console.log(
    "inherited milestone, read-only downstream and live dependency conflicts OK",
  );
  await touchTimeline(m, () => api(a, "read"));
  await mobileLayout(m);
  await openTask(a);
  await openTask(b);
  await dialog(b).getByText("特性描述", { exact: true }).click();
  await btn(dialog(b), "源码").click();
  const md = b.locator(".mdEditor textarea").first();
  await md.fill("## 未提交的内容");
  assert.equal(
    (await api(a, "read")).data.projects[0].features[0].tasks[0].description,
    undefined,
  );
  await name(a).fill("新名称");
  const t = Date.now();
  await save(a);
  await m
    .locator("button.childName")
    .filter({ hasText: "新名称" })
    .first()
    .waitFor({ state: "attached" });
  await b.waitForFunction(
    () =>
      document.querySelector('dialog input[maxlength="80"]')?.value ===
      "新名称",
  );
  assert.equal(await md.inputValue(), "## 未提交的内容");
  console.log(
    "desktop + mobile update and local Markdown preserved",
    Date.now() - t,
    "ms",
  );
  await save(b);
  let current = await api(a, "read");
  assert.equal(
    current.data.projects[0].features[0].tasks[0].description,
    "## 未提交的内容",
  );
  await openTask(a);
  await openTask(b);
  await name(b).fill("我的修改");
  await name(a).fill("他人修改");
  await save(a);
  await b.locator(".draftReview").waitFor();
  assert.ok(await btn(dialog(b), "保存").isDisabled());
  await btn(b, "名称 · 保留我的修改").click();
  await save(b);
  console.log("field conflict resolved");
  await a
    .locator("button.childName")
    .filter({ hasText: "我的修改" })
    .first()
    .waitFor();
  await openTask(b);
  await name(b).fill("保留草稿");
  let raced = false;
  await b.route("**/api/plan", async (route) => {
    const req = route.request().postDataJSON();
    if (req.op === "save" && !raced) {
      raced = true;
      const r = await api(a, "read");
      r.data.projects[1].name += "改";
      const replacement = { data: r.data, revision: r.revision };
      // A six-field client may discard the Markdown saved above. Reject
      // that client without consuming the version, then race two current ones.
      await assert.rejects(api(a, "save", replacement), /save 409/);
      const concurrent = await api(a, "save", {
        ...replacement,
        featureTree: true,
        planning: true,
        dependencyTree: true,
      });
      assert.equal(concurrent.revision, r.revision + 1);
      assert.equal(
        concurrent.data.projects[0].features[0].tasks[0].description,
        "## 未提交的内容",
      );
    }
    await route.continue();
  });
  await btn(dialog(b), "保存").click();
  await dialog(b)
    .getByText(/保存失败，已保留当前草稿/)
    .waitFor();
  assert.equal(await name(b).inputValue(), "保留草稿");
  await save(b);
  assert.ok(raced);
  console.log("409 preserved and retried");
  await btn(a, "工作日历").click();
  await a.getByRole("button", { name: "2027-01-04 工作日" }).click();
  await btn(a, "人力管理").click();
  await a
    .getByRole("alertdialog")
    .getByRole("button", { name: "继续编辑" })
    .click();
  assert.ok(await a.locator(".calendarPanel[data-draft]").count());
  await btn(a, "项目排期").click();
  await a
    .getByRole("alertdialog")
    .getByRole("button", { name: "放弃修改" })
    .click();
  await btn(a, "项目设置").click();
  await btn(dialog(a), "删除").click();
  await btn(dialog(a), "确认删除").click();
  await dialog(a).waitFor({ state: "hidden" });
  assert.deepEqual(
    (await api(a, "read")).members.find((x) => x.id === member.id).projects,
    [],
  );
  await a.keyboard.press("Control+z");
  await a.waitForFunction(() =>
    document.body.innerText.includes("撤销上次修改 · 已保存"),
  );
  assert.deepEqual(
    (await api(a, "read")).members.find((x) => x.id === member.id).projects,
    ["alpha"],
  );
  console.log("calendar guard + delete and undo OK");
  await btn(a, "管理员系统").click();
  await btn(a, "生成邀请码").click();
  await a.getByLabel("本组邀请码").waitFor();
  await btn(b, "管理员系统").click();
  await btn(b, "重新生成").click();
  await b.getByLabel("本组邀请码").waitFor();
  await btn(a, "撤销邀请码").click();
  await a.getByText(/工作组或邀请码已更新/).waitFor();
  await btn(b, "撤销邀请码").click();
  await b.getByText(/本组待使用的邀请码已撤销/).waitFor();
  console.log("replaced invitation protected");
  const grantUI = (p) => p.locator(".grant").filter({ hasText: "测试成员" });
  for (const page of [a, b]) await grantUI(page).locator("summary").click();
  await grantUI(a).locator("input[type=checkbox]").last().check();
  await grantUI(b).locator("input[type=checkbox]").nth(2).check();
  await btn(grantUI(b), "应用权限").click();
  await btn(grantUI(a), "放弃并查看最新权限").waitFor();
  assert.ok(await btn(grantUI(a), "应用权限").isDisabled());
  await btn(grantUI(a), "放弃并查看最新权限").click();
  assert.ok(
    await grantUI(a).locator("input[type=checkbox]").nth(2).isChecked(),
  );
  console.log("stale permission draft blocked");
  assert.deepEqual(errors, []);
  console.log("PASS");
} catch (e) {
  console.error(e.message.slice(0, 850), errors);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (unified) await unified.close();
  else {
    phone?.stop();
    server?.close();
    other?.close();
  }
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
