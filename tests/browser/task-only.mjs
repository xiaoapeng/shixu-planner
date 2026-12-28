import assert from "node:assert/strict";
import { once } from "node:events";
import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { owner } from "../../portable/factory.mjs";
import { handle } from "../../src/server/service.ts";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:"),
  server = makeServer(db);
const read = () => db.one("select revision,data from teams where id='demo'");
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url =
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha";
  const { data, revision } = await (
    await handle(db, owner, { op: "read" }, "")
  ).json();
  const project = data.projects[0];
  const task = (id, name, start, days = 1) => ({
    id,
    name,
    start,
    days,
    rate: 1,
    owner: data.people[0].id,
  });
  Object.assign(project, {
    from: "2027-01-04",
    to: "2027-02-26",
    phases: [],
    marks: [],
    features: [
      { id: "account", name: "账号与权限", color: 0, tasks: [] },
      {
        id: "login",
        parentId: "account",
        name: "用户登录",
        color: 1,
        tasks: [
          task("sms", "验证码登录", "2027-01-04", 2),
          task("pwd", "密码登录", "2027-01-08"),
        ],
      },
      {
        id: "roles",
        parentId: "account",
        name: "权限管理",
        color: 2,
        tasks: [task("role", "角色配置", "2027-02-22")],
      },
      { id: "blank", name: "空分组", color: 3, tasks: [] },
      ...Array.from({ length: 10 }, (_, i) => ({
        id: "level" + i,
        name: "子分组" + i,
        color: 3,
        ...(i ? { parentId: "level" + (i - 1) } : {}),
        tasks: i === 9 ? [task("deep", "深层未排期", "")] : [],
      })),
    ],
    rootTasks: [task("root", "版本发布", "2027-02-26")],
    overheads: [
      {
        id: "meeting",
        name: "例会",
        scope: "custom",
        from: "2027-01-04",
        to: "2027-01-04",
        owner: data.people[0].id,
        mode: "rate",
        rate: 0.25,
      },
    ],
  });
  data.projects = [project];
  data.calendar = {};
  const result = await handle(
    db,
    owner,
    {
      op: "save",
      data,
      revision,
      group: "demo",
      planning: true,
      featureTree: true,
      phaseDependencies: true,
      resources: true,
      dualDelivery: true,
      phaseDeadlines: true,
    },
    "",
  );
  assert.equal(result.status, 200, (await result.json()).error);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const errors = [];
  const client = async (width) => {
    const mobile = width < 680;
    const page = await browser.newPage({
      viewport: { width, height: mobile ? 844 : 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.setDefaultTimeout(4000);
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page, server);
    await page.goto(url);
    await page.locator(".timeRuler").waitFor();
    const button = (name) => page.getByRole("button", { name, exact: true });
    const row = (id) => page.locator('[data-rel-row="' + id + '"]');
    return { page, button, row, only: button("仅执行项") };
  };
  const { page, button, row, only } = await client(1440);
  const before = await read();
  await button("全局").click();
  await row("account").locator(".featureName").click();
  const ids = () =>
    page
      .locator(".row[data-rel-row]")
      .evaluateAll((rows) => rows.map((r) => r.dataset.relRow));
  const folded = await ids();
  assert.ok(!folded.includes("sms"));
  const total = await page.locator(".sheet footer").innerText();
  assert.equal(await only.getAttribute("aria-pressed"), "false");
  await only.press("Space");
  const expected = ["sms", "pwd", "role", "deep", "root"];
  assert.deepEqual(await ids(), expected);
  assert.equal(await page.locator(".row.parent").count(), 0);
  assert.equal(await page.locator(".sheet footer").innerText(), total);
  assert.ok(
    await row("sms").locator(".risky").isVisible(),
    "隐藏公共投入仍计算冲突",
  );
  assert.match(
    await row("sms").locator(".planLabel").getAttribute("title"),
    /账号与权限 \/ 用户登录 \/ 验证码登录/,
  );
  await row("deep").locator(".taskPath").click();
  const path = page.getByRole("dialog", { name: "执行项路径" });
  assert.match(
    await path.innerText(),
    /子分组0[\s\S]*子分组9[\s\S]*深层未排期/,
  );
  await page.keyboard.press("Escape");
  await row("root").locator(".taskPath").click();
  assert.match(await path.innerText(), /项目根[\s\S]*版本发布/);
  await button("关闭").click();
  await button("特性树").click();
  assert.equal(await only.count(), 0);
  assert.deepEqual(await ids(), folded);
  await button("时间轴").click();
  assert.deepEqual(await ids(), expected);
  await only.click();
  assert.deepEqual(await ids(), folded);
  await only.click();
  await button("自动紧凑排列").click();
  assert.equal((await ids()).length, 4, "同分组可合并，不跨组");
  await button("折叠空档").click();
  await page.locator(".gapToggle").first().waitFor();
  await only.click();
  assert.ok(await button("展开全部").isVisible());
  assert.ok(await button("展开为单行").isVisible());
  await only.click();
  await button("展开为单行").click();
  await button("展开全部").click();
  await button("筛选").click();
  assert.equal(await button("公共投入").count(), 0);
  await page.getByPlaceholder("名称、描述或成员").fill("账号与权限");
  await button("完成筛选").click();
  assert.deepEqual(await ids(), ["sms", "pwd", "role"]);
  await page.reload();
  await row("sms").waitFor();
  assert.equal(await only.getAttribute("aria-pressed"), "true");
  assert.deepEqual(await ids(), expected);
  assert.deepEqual(await read(), before);
  await only.click();
  await button("筛选").click();
  await button("公共投入").click();
  await button("完成筛选").click();
  assert.ok(await page.locator(".overheadRow").isVisible());
  await only.click();
  assert.equal(await page.locator(".overheadRow").count(), 0);
  await page.getByText("仅执行项已隐藏公共投入").waitFor();
  await button("显示分组").click();
  assert.ok(await page.locator(".overheadRow").isVisible());
  await button("筛选").click();
  await button("工作").click();
  await page.getByPlaceholder("名称、描述或成员").fill("绝无匹配名称");
  await button("完成筛选").click();
  await only.click();
  assert.match(await page.locator(".noRows").innerText(), /暂无匹配的执行项/);
  await button("清除筛选").click();
  assert.deepEqual(await ids(), expected);
  await page.close();
  const viewer = await client(390);
  // UI fixture only; saved state must still be identical after navigation.
  await viewer.page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.me) json.me = { ...json.me, manager: false, projects: [] };
    await route.fulfill({ response, json });
  });
  await viewer.page.reload();
  await viewer.button("视图").tap();
  await viewer.only.tap();
  await viewer.button("视图").tap();
  assert.equal(
    await viewer.page.locator(".childName.movable,.bar.editable").count(),
    0,
  );
  await viewer.row("sms").locator(".taskPath").tap();
  await viewer.button("关闭").tap();
  await viewer.page.close();
  assert.deepEqual(await read(), before);
  for (const width of [320, 390, 430]) {
    const { page: p, button: btn, row: r, only: toggle } = await client(width);
    await btn("视图").tap();
    const controls = p.locator(".axisTools button");
    assert.deepEqual(
      await controls.evaluateAll((nodes) =>
        nodes.map((b) => b.getAttribute("aria-label")),
      ),
      ["仅执行项", "自动紧凑排列", "折叠空档"],
    );
    const boxes = await controls.evaluateAll((nodes) =>
      nodes.map((b) => b.getBoundingClientRect().toJSON()),
    );
    assert.ok(
      boxes.every(
        (b) => b.height >= 40 && b.top === boxes[0].top && b.right <= width,
      ),
    );
    await toggle.tap();
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    await btn("视图").tap();
    assert.equal(await p.locator(".row.parent").count(), 0);
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    const first = r("sms");
    const reveal = first.locator(".taskPath");
    await reveal.tap();
    const path = p.getByRole("dialog", { name: "执行项路径" });
    assert.match(
      await path.innerText(),
      /账号与权限[\s\S]*用户登录[\s\S]*验证码登录/,
    );
    await btn("关闭").tap();
    assert.ok(
      await reveal.evaluate(
        (el) =>
          document.activeElement === el ||
          document.activeElement === document.body,
      ),
    );
    await r("deep").locator(".taskPath").tap();
    assert.match(await path.innerText(), /子分组9/);
    assert.ok(
      await path.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await btn("关闭").tap();
    await first.locator(".childName").tap();
    await p.locator("dialog[open] .taskTabs").waitFor();
    await btn("取消").tap();
    await btn("恢复分组").tap();
    await r("account").waitFor();
    await btn("视图").tap();
    await toggle.tap();
    await btn("全局").tap();
    await btn("自动紧凑排列").tap();
    await btn("折叠空档").tap();
    await p.locator(".gapToggle").first().waitFor();
    assert.equal(await p.locator(".row.child").count(), 4);
    await btn("展开全部").tap();
    await btn("展开为单行").tap();
    await btn("日").tap();
    await btn("视图").tap();
    assert.deepEqual(await read(), before);
    if (width === 430) {
      const session = await p.context().newCDPSession(p);
      const touch = (type, x, y) =>
        session.send("Input.dispatchTouchEvent", {
          type: "touch" + type,
          touchPoints: x == null ? [] : [{ x, y, id: 1 }],
        });
      const label = first.locator(".childName");
      const b = await label.boundingBox();
      const x = b.x + b.width / 2,
        y = b.y + b.height / 2;
      const date = p.getByLabel("定位日期");
      const start = await date.inputValue();
      await touch("Start", x, y);
      await touch("Move", x - 62, y);
      await touch("End");
      assert.notEqual(await date.inputValue(), start);
      await btn("特性树").tap();
      await r("account").waitFor();
      await btn("时间轴").tap();
      await date.fill(start);
      const step = (await p.locator(".timeRuler").boundingBox()).width / 5;
      for (const end of ["Cancel", "End"]) {
        await touch("Start", x, y);
        await p
          .getByText(/已选中.*拖动/)
          .first()
          .waitFor();
        await touch("Move", x + step, y);
        await p.locator(".dragTip").waitFor();
        if (end === "Cancel") {
          await touch(end);
          assert.deepEqual(await read(), before);
        } else {
          const save = p.waitForResponse(
            (r) =>
              r.url().endsWith("/api/plan") &&
              r.request().postDataJSON()?.op === "save",
          );
          await touch(end);
          assert.ok((await save).ok());
          const after = await read();
          const changed = JSON.parse(before.data);
          changed.projects[0].features[1].tasks[0].start = "2027-01-05";
          assert.deepEqual(JSON.parse(after.data), changed);
          assert.equal(after.revision, before.revision + 1);
          await btn("撤销").tap();
          await p
            .locator(".toast")
            .filter({ hasText: "撤销上次修改" })
            .waitFor();
          assert.deepEqual(
            JSON.parse((await read()).data),
            JSON.parse(before.data),
          );
        }
      }
      await session.detach();
    }
    await p.close();
  }
  console.log(
    "仅执行项 · 深层分组、筛选、路径、记忆、手机三开关、横滑、取消、改期和撤销通过",
  );
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
