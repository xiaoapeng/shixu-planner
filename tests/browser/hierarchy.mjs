import { checkSlowWrite } from "../slow-write.mjs";
import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";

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
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 920 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(4500);
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true });
  const dialog = page.locator("dialog[open]");
  const row = (id) => page.locator('[data-tree-id="' + id + '"]');
  const read = () =>
    page.evaluate(async () => {
      const r = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json", "x-shixu": "1" },
        body: JSON.stringify({ op: "read", group: "demo" }),
      });
      if (!r.ok) throw Error("read " + r.status);
      return r.json();
    });
  const save = async (action, client = page) => {
    const done = client.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await action();
    const response = await done;
    assert.equal(response.status(), 200);
    await dialog.waitFor({ state: "hidden" });
    return (await read()).data.projects[0];
  };
  const drag = async (id, target) => {
    const grip = row(id).locator(".treeGrip");
    await grip.scrollIntoViewIfNeeded();
    const a = await grip.boundingBox();
    const b = await row(target).boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 112, b.y + b.height / 2, { steps: 10 });
    await page.mouse.up();
  };
  await signIn(page, server);
  await page.goto("http://127.0.0.1:" + server.address().port);
  await button("特性树").click();
  const addChild = row("at0").getByRole("button", {
    name: "添加子项",
    exact: true,
  });
  const prev = await read();
  async function lostResponse(confirm) {
    const gate = Promise.withResolvers();
    let writes = 0;
    await page.route("**/api/plan", async (route) => {
      const op = route.request().postDataJSON().op;
      if (op === "save") {
        writes++;
        assert.equal((await route.fetch()).status(), 200);
        return route.abort();
      }
      if (op === "read" && writes) return route.abort();
      if (op === "poll" && writes) await gate.promise;
      return route.continue();
    });
    try {
      await button(confirm, dialog).click();
      await dialog.locator(".saveFailure").waitFor();
      const message = await dialog.innerText();
      assert.match(message, /暂时无法确认保存结果/);
      assert.doesNotMatch(message, /未添加子项|未保存，请检查/);
      if (confirm === "确认拆分")
        await dialog.getByLabel("第一项工作量（人日）").fill("1.75");
    } finally {
      gate.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
    if (confirm === "确认拆分") {
      await dialog.getByText(/上次拆分已保存/).waitFor();
      const copy = dialog.getByLabel("第一项工作量（人日）");
      assert.equal(await copy.inputValue(), "1.75");
      assert.ok((await copy.isEditable()) === false);
      await button("关闭", dialog).click();
      await button("放弃修改").click();
    }
    await dialog.waitFor({ state: "hidden" });
    assert.equal(writes, 1);
    return (await read()).data.projects[0];
  }
  await addChild.click();
  await button("取消", dialog).click();
  assert.equal((await read()).revision, prev.revision);
  await addChild.click();
  await dialog.getByLabel("子项名称").fill("原工作");
  const other = structuredClone(prev.data);
  other.projects[1].name += "更名";
  const origin = new URL(page.url()).origin;
  const remote = await page.request.post(origin + "/api/plan", {
    headers: { origin, "x-shixu": "1" },
    data: {
      op: "save",
      group: "demo",
      revision: prev.revision,
      data: other,
      planning: true,
      resources: true,
      featureTree: true,
      dependencyTree: true,
      dualDelivery: true,
      phaseDependencies: true,
    },
  });
  assert.equal(remote.status(), 200);
  await page
    .getByRole("dialog", { name: "计划已更新" })
    .waitFor({ timeout: 15000 });
  assert.equal(await dialog.getByLabel("子项名称").inputValue(), "原工作");
  assert.equal(await button("确认添加", dialog).isDisabled(), true);
  assert.equal(await dialog.locator("[data-draft]").count(), 1);
  await button("已核对，保留输入", dialog).click();
  const added = await lostResponse("确认添加");
  const [inherited] = added.features.find((f) => f.id === "at0").tasks;
  assert.equal(inherited.name, "原工作");
  const original = prev.data.projects[0].features[0].tasks[0];
  for (const key of ["days", "owner", "start", "profile", "actual"])
    assert.deepEqual(inherited[key], original[key]);
  const restored = await save(() => page.keyboard.press("Control+z"));
  assert.ok(restored.features[0].tasks.some((t) => t.id === "at0"));
  let p = await save(() => drag("b", "a"));
  assert.equal(p.features.find((f) => f.id === "b").parentId, "a");
  await row("a").locator(".featureName").click();
  assert.equal(await row("b").count(), 0);
  await row("a").locator(".featureName").click();
  const before = await read();
  await drag("a", "b");
  assert.equal((await read()).revision, before.revision);
  p = await save(() => drag("at0", ""));
  assert.equal(p.rootTasks[0].id, "at0");
  p = await save(() => page.keyboard.press("Control+z"));
  assert.equal(p.features.find((f) => f.id === "a").tasks[0].id, "at0");
  await row("at0").locator(".treeGrip").click();
  await button("拆分", dialog).click();
  const splitDays = dialog.getByLabel("第一项工作量（人日）");
  await splitDays.fill("1.25");
  await checkSlowWrite(
    page,
    "save",
    "第一项工作量（人日）",
    "确认拆分",
    "移动",
  );
  await splitDays.fill("2");
  p = await lostResponse("确认拆分");
  const parts = p.features.find((f) => f.id === "at0").tasks;
  assert.deepEqual(
    parts.map((t) => t.days),
    [2, 2],
  );
  await page.reload();
  await row(parts[0].id).waitFor();
  await button("项目人力").click();
  const metric = page.locator(".demandMetrics > div").first();
  assert.match(await metric.innerText(), /59 人日/);
  await page.getByLabel("人力统计范围").selectOption("a");
  assert.match(await metric.innerText(), /32 人日/);
  await button("时间轴").click();
  await page.locator(".row.child").filter({ hasText: parts[1].name }).waitFor();
  console.log(
    "drag, fold, cycle prevention, root, undo, split, reload, timeline and effort OK",
  );
  for (const summary of [true, false]) {
    await button("新建特性").click();
    if (summary) await button("汇总节点", dialog).click();
    const name = summary ? "产品规划" : "上线公告";
    await dialog.locator('input[maxlength="80"]').first().fill(name);
    await dialog.getByLabel("节点类型").selectOption("L1");
    assert.equal(await dialog.getByLabel("上级节点").inputValue(), "");
    if (summary)
      assert.equal(
        await dialog.getByText("投入排期", { exact: true }).count(),
        0,
      );
    p = await save(() => button("保存", dialog).click());
    const item = (summary ? p.features : p.rootTasks).find(
      (n) => n.name === name,
    );
    assert.equal(item.kind, "L1");
    assert.equal("days" in item, !summary);
  }
  await button("特性树").click();
  const rev = (await read()).revision;
  await drag("at2", "at1");
  await button("转为汇总并移入", dialog).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await read()).revision, rev);
  await drag("at2", "at1");
  p = await save(() => button("转为汇总并移入", dialog).click());
  const converted = p.features.find((f) => f.id === "at1");
  assert.deepEqual(
    converted.tasks.map((t) => t.days),
    [4, 5],
  );
  await row("at0").locator(".treeGrip").click();
  await button("批量改期", dialog).click();
  assert.equal(await dialog.locator(".shiftPreview").count(), 2);
  p = await save(() => button("确认调整", dialog).click());
  assert.equal(
    p.features.find((f) => f.id === "at0").tasks[0].start,
    "2027-01-05",
  );
  console.log("conversion confirmation, cancel and batch reschedule OK");
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  phone.on("pageerror", (e) => errors.push(e.message));
  phone.setDefaultTimeout(4500);
  await signIn(phone, server);
  await phone.goto(page.url());
  const grip = phone.locator('[data-tree-id="at0"] .treeGrip');
  await grip.waitFor();
  const shot = async (name) => {
    if (process.env.TREE_SCREENSHOTS)
      await phone.screenshot({ path: "work/mobile-" + name + ".png" });
  };
  await shot("nested");
  await grip.tap();
  const popup = phone.locator("dialog[open]");
  await popup.waitFor();
  await shot("manage");
  await phone.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  const session = await phone.context().newCDPSession(phone);
  const touch = (type, el) =>
    session.send("Input.dispatchTouchEvent", {
      type: "touch" + type,
      touchPoints: el
        ? [{ x: el.x + el.width / 2, y: el.y + el.height / 2, id: 1 }]
        : [],
    });
  const source = await grip.boundingBox();
  const target = await phone.locator('[data-tree-id=""]').boundingBox();
  await save(async () => {
    await touch("Start", source);
    await touch("Move", { ...source, y: source.y - 28 });
    await touch("Move", target);
    await touch("End");
  }, phone);
  assert.equal(
    (await read()).data.projects[0].features.find((f) => f.id === "at0")
      .parentId,
    undefined,
  );
  assert.equal(await popup.count(), 0);
  console.log("phone tap and drag to root OK");
  assert.deepEqual(errors, []);
  console.log("root summary and executable with the same label OK");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
