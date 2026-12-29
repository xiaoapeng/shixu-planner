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
  await signIn(page, server);
  const url =
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha";
  await page.goto(url);
  await button("项目设置").click();
  const base = await read();
  const name = dialog.getByLabel("项目名称", { exact: true });
  const original = await name.inputValue();
  await name.fill(original + "草稿");
  const addPhase = button("添加阶段", dialog);
  const names = dialog.getByLabel("阶段名称", { exact: true });
  const dates = dialog.getByLabel("阶段开始日期", { exact: true });
  const marks = dialog.getByLabel("里程碑名称", { exact: true });
  const markDates = dialog.getByLabel("里程碑日期", { exact: true });
  await addPhase.click();
  assert.equal(await name.inputValue(), original + "草稿");
  assert.ok(
    await names.first().evaluate((el) => document.activeElement === el),
  );
  await names.first().fill("架构核对");
  await dates.first().fill("2027-01-08");
  await names.first().press("Enter");
  assert.equal(await dates.nth(1).inputValue(), "2027-01-11");
  await names.nth(1).fill("联调准备");
  await dates.nth(1).fill("2027-01-08");
  await button("保存", dialog).click();
  assert.match(await dialog.innerText(), /起点.*重复|已有阶段|同一天/);
  assert.equal((await read()).revision, base.revision);
  await dates.nth(1).fill("2027-01-11");
  await button("添加里程碑", dialog).click();
  await marks.first().fill("送样");
  await markDates.first().fill("2027-01-11");
  await marks.first().press("Enter");
  await marks.nth(1).fill("评审");
  await markDates.nth(1).fill("2027-01-11");
  await marks.nth(1).press("Enter");
  assert.equal(await marks.count(), 3);
  await button("撤销草稿修改", dialog).click();
  assert.equal(await marks.count(), 2);
  await button("重做草稿修改", dialog).click();
  assert.equal(await marks.count(), 3);
  const capture = async (p, id) => {
    if (process.env.SHIXU_STAGE === "steps")
      await p.screenshot({ path: "work/steps-release/" + id + ".png" });
  };
  await capture(page, "project");
  const changed = await save(() => button("保存", dialog).click());
  assert.equal(changed.name, original + "草稿");
  assert.equal(changed.phases.length, base.data.projects[0].phases.length + 2);
  assert.equal(changed.marks.length, base.data.projects[0].marks.length + 2);
  assert.equal((await read()).revision, base.revision + 1);
  await save(() => page.keyboard.press("Meta+z"));
  assert.deepEqual((await read()).data.projects[0], base.data.projects[0]);
  console.log(
    "项目草稿、跨周连录、重复阶段、同日里程碑、空行、草稿和整批撤销通过",
  );
  const ruler = page.locator(".timeRuler");
  const tick = ruler.locator('.timeTicks span[title^="2027-01-12"]');
  await tick.click();
  const pick = page.getByRole("group", { name: "2027-01-12 添加" });
  await capture(page, "date");
  await button("添加阶段", pick).click();
  assert.equal(await dates.first().inputValue(), "2027-01-12");
  await names.first().fill("分段开发");
  await names.first().press("Enter");
  await names.nth(1).fill("分段联调");
  await capture(page, "batch");
  const done = await save(() => button("保存", dialog).click());
  assert.deepEqual(
    done.phases
      .filter((v) => v.name.startsWith("分段"))
      .map((v) => v.date)
      .sort(),
    ["2027-01-12", "2027-01-13"],
  );
  await tick.click();
  await button("添加里程碑", pick).click();
  assert.equal(await markDates.first().inputValue(), "2027-01-12");
  await button("取消", dialog).click();
  await tick.dblclick();
  assert.equal(await page.locator(".dateActions").count(), 0);
  assert.equal(await dialog.count(), 0);
  assert.deepEqual(errors, []);
  console.log("日历选日、阶段连录、里程碑预填和双击复位通过");

  await page.reload();
  await tick.click();
  assert.equal(await button("添加阶段", pick).isDisabled(), true);
  await page.keyboard.press("Escape");
  assert.equal(await pick.count(), 0);
  await ruler.press("Enter");
  const popup = page.locator(".dateActions");
  const selected = await popup.locator("strong").innerText();
  await ruler.press("ArrowRight");
  assert.notEqual(await popup.locator("strong").innerText(), selected);
  await ruler.press("Enter");
  assert.match(await page.locator(":focus").innerText(), /添加阶段|添加里程碑/);
  await page.keyboard.press("Escape");
  assert.equal(await popup.count(), 0);
  const box = await ruler.boundingBox();
  await page.mouse.move(box.x + box.width * 0.65, box.y + 42);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + 42, { steps: 7 });
  await page.mouse.up();
  assert.equal(await page.locator(".dateActions").count(), 0);
  assert.equal(await dialog.count(), 0);
  await page.reload();
  // Before the first ResizeObserver measurement the same date is already
  // visible, but its x position still belongs to the initial narrow layout.
  const markLane = page.locator('.matrix[data-columns="split"] .markRow .lane');
  await markLane.waitFor();
  await tick.click({ trial: true });
  const press = await markLane.evaluateHandle((lane) => {
    const hit = {};
    lane.addEventListener(
      "pointerdown",
      (event) => {
        const column = [...document.querySelectorAll(".timeTicks span")].find(
          (el) => {
            const { left, right } = el.getBoundingClientRect();
            return left <= event.clientX && event.clientX < right;
          },
        );
        hit.date = column?.title.slice(0, 10);
      },
      { capture: true, once: true },
    );
    return hit;
  });
  const target = await tick.boundingBox();
  const lane = await markLane.boundingBox();
  await page.mouse.click(target.x + target.width / 2, lane.y + 1);
  const { date } = await press.jsonValue();
  await press.dispose();
  assert.equal(date, "2027-01-12", "按下时应命中目标日期列");
  assert.equal(
    await markDates.first().inputValue(),
    date,
    "预填应与按下时的日期相同",
  );
  await button("取消", dialog).click();
  const phone = await browser.newPage({
    viewport: { width: 320, height: 690 },
    hasTouch: true,
    isMobile: true,
  });
  phone.setDefaultTimeout(4500);
  phone.on("pageerror", (e) => errors.push(e.message));
  await signIn(phone, server);
  await phone.goto(url);
  const form = phone.locator("dialog[open]");
  const fits = async (el) =>
    assert.ok(
      await el.evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
      "手机宽度溢出",
    );
  const phoneRuler = phone.locator(".timeRuler");
  await phoneRuler.waitFor();
  await phoneRuler.tap({ position: { x: 20, y: 44 } });
  const menu = phone.locator(".dateActions");
  const bb = await menu.boundingBox();
  assert.ok(bb && bb.x >= 0 && bb.x + bb.width <= 320);
  const picked = await menu.locator("strong").innerText();
  await capture(phone, "phone-date");
  await button("添加里程碑", menu).tap();
  const items = form.getByLabel("里程碑名称", { exact: true });
  assert.equal(
    await form.getByLabel("里程碑日期", { exact: true }).first().inputValue(),
    picked,
  );
  await items.first().fill("首次送测");
  await button("继续添加里程碑", form).tap();
  await items.last().fill("确认质量");
  await fits(form);
  await capture(phone, "phone-marks");
  await button("取消", form).tap();
  await button("放弃修改", phone.getByRole("alertdialog")).tap();
  await button("添加阶段", phone).tap();
  await form.getByLabel("阶段名称", { exact: true }).fill("项目启动沟通");
  await button("第1个阶段颜色", form).tap();
  await fits(form);
  await capture(phone, "phone-phase");
  await button("绿色", form).tap();
  await button("继续添加阶段", form).tap();
  const second = form.getByLabel("阶段名称", { exact: true }).last();
  await second.fill("下阶段");
  await fits(form);
  await button("保存", form).tap();
  await form.waitFor({ state: "hidden" });
  const after = await read();
  assert.equal(
    after.data.projects[0].phases.find((v) => v.name === "项目启动沟通").color,
    6,
  );
  assert.equal(
    after.data.projects[0].marks.length,
    base.data.projects[0].marks.length,
  );
  console.log(
    "拖动不误建、已占起点禁用、里程碑行直达、320px 连录改色与取消通过",
  );
  await button("添加里程碑", phone).tap();
  await items.first().fill("保留草稿");
  await button("项目设置").click();
  await name.fill("并发修改");
  await save(() => button("保存", dialog).click());
  await form.getByText(/计划已更新/).waitFor();
  assert.ok(await button("保存", form).isDisabled());
  assert.equal(await items.first().inputValue(), "保留草稿");
  await phone.close();
  const reader = await browser.newPage();
  reader.setDefaultTimeout(4500);
  await signIn(reader, server);
  await reader.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.me) json.me = { ...json.me, manager: false, projects: [] };
    await route.fulfill({ response, json });
  });
  await reader.goto(url);
  await reader.locator(".timeTicks span").first().click();
  assert.equal(await reader.locator(".dateActions").count(), 0);
  assert.equal(await button("添加阶段", reader).count(), 0);
  assert.equal(await button("添加里程碑", reader).count(), 0);
  await reader.close();

  await page.locator(".projectName").click();
  await button("新建项目").click();
  await name.fill("批量建立计划");
  await dialog.getByLabel("项目开始", { exact: true }).fill("2027-01-04");
  await dialog.getByLabel("项目结束", { exact: true }).fill("2027-01-29");
  await addPhase.click();
  const paste = async (locator, content) =>
    locator.evaluate((el, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, content);
  await paste(names.first(), "准备\t2027/1/4\r\n研发\t2027-02-30");
  assert.equal(await names.count(), 1);
  assert.equal(await names.first().inputValue(), "");
  assert.match(await dialog.innerText(), /第 2 行日期无效/);
  await paste(
    names.first(),
    "准备\t2027/1/4\r\n研发\t2027-01-07\n验收\t2027-01-18",
  );
  assert.equal(await names.count(), 3);
  await button("撤销草稿修改", dialog).click();
  assert.equal(await names.count(), 1);
  await button("重做草稿修改", dialog).click();
  assert.equal(await dates.last().inputValue(), "2027-01-18");
  await button("添加里程碑", dialog).click();
  await paste(marks.first(), "启动会\n第二次例会");
  assert.equal(await marks.count(), 2);
  assert.equal(await markDates.last().inputValue(), "2027-01-05");
  await save(() => button("保存", dialog).click());
  const created = (await read()).data.projects.find(
    (v) => v.name === "批量建立计划",
  );
  assert.deepEqual(
    created.phases.map((v) => v.name),
    ["准备", "研发", "验收"],
  );
  assert.equal(created.marks.length, 2);
  console.log(
    "新建项目、自定阶段替代默认项、多行粘贴、错误行保护、粘贴撤回与重做通过",
  );
  assert.deepEqual(errors, []);
  console.log("版本更新保留草稿且禁止过期提交，只读时间轴无新增入口");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
