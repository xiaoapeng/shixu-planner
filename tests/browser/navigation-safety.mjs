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
const errors = [];
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  async function redoShortcut(p) {
    const platform = await p.evaluate(() => navigator.platform);
    return /Mac|iP(ad|hone|od)/i.test(platform)
      ? "Meta+Shift+z"
      : /^Win/i.test(platform)
        ? "Control+y"
        : "Control+Shift+z";
  }
  async function check(label, test) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 780 } });
    const btn = (name) => p.getByRole("button", { name, exact: true });
    p.setDefaultTimeout(3500);
    p.on("pageerror", (e) => errors.push(e.message));
    try {
      await signIn(p, server);
      await p.goto(url + "/?group=demo&project=alpha");
      await p.locator(".sheet .row.child").first().waitFor();
      await test(p, btn);
      console.log("PASS", label);
    } catch (e) {
      errors.push(label + " " + e.message);
    } finally {
      await p.close();
    }
  }
  await check("当前工作组不重置视图", async (p, btn) => {
    await btn("月").click();
    await p.locator(".top .team").click();
    await p.locator("dialog .listRow").filter({ hasText: "当前组" }).click();
    await p.locator("dialog").waitFor({ state: "detached" });
    assert.equal(await p.locator(".toolbar .segments .on").innerText(), "月");
  });
  await db.write(
    "INSERT INTO teams (id,name,revision,data,members,history) SELECT 'other','第二组',revision,data,members,history FROM teams WHERE id='demo'",
  );
  await check("离开选组后，慢响应不能关闭新草稿", async (p) => {
    const pending = Promise.withResolvers();
    const started = Promise.withResolvers();
    await p.route("**/api/plan", async (route) => {
      const body = route.request().postDataJSON();
      if (body.op === "read" && body.group === "other") {
        started.resolve();
        await pending.promise;
      }
      await route.continue();
    });
    try {
      await p.locator(".top .team").click();
      await p.locator("dialog .listRow").filter({ hasText: "第二组" }).click();
      await Promise.race([
        started.promise,
        p.waitForTimeout(2000).then(() => {
          throw Error("未请求第二组");
        }),
      ]);
      await p.keyboard.press("Escape");
      await p.locator('[data-rel-row="at1"] .childName').click();
      const input = p.locator("dialog input").first();
      await input.fill("保留我的草稿");
      await p.locator("dialog [data-draft]").first().waitFor();
      const response = p.waitForResponse(
        (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON().group === "other",
      );
      pending.resolve();
      await (await response).finished();
      await p.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(() => r(true))),
          ),
      );
      assert.match(p.url(), /group=demo/);
      assert.equal(await input.inputValue(), "保留我的草稿");
    } finally {
      pending.resolve();
    }
  });
  await check(
    "日历逐步撤回日期和整年替换，恢复原值后仍能撤回本地操作",
    async (p, btn) => {
      const redoKey = await redoShortcut(p);
      await btn("工作日历").click();
      const days = ["2027-01-04", "2027-01-05"].map((d) =>
        p.locator('.month button[title^="' + d + '"]'),
      );
      const state = () =>
        Promise.all(days.map((el) => el.getAttribute("aria-label")));
      const before = await state();
      const revision = async () =>
        (await db.one("SELECT revision FROM teams WHERE id='demo'")).revision;
      const initial = await revision();
      await days[0].click();
      const one = await state();
      await days[1].click();
      const both = await state();
      await p.keyboard.press("Control+z");
      assert.deepEqual(await state(), one);
      await p.keyboard.press("Meta+z");
      assert.deepEqual(await state(), before);
      assert.equal(await p.locator(".calendarPanel[data-draft]").count(), 0);
      await btn("下一年").click();
      await p.keyboard.press(redoKey);
      assert.deepEqual(await state(), one);
      await btn("重做上一步").click();
      assert.deepEqual(await state(), both);
      await btn("恢复法定安排").click();
      assert.deepEqual(await state(), before);
      assert.equal(await p.locator(".calendarPanel[data-draft]").count(), 0);
      await btn("撤销上一步").click();
      assert.deepEqual(await state(), both);
      await p.keyboard.press(redoKey);
      assert.deepEqual(await state(), before);
      await p.keyboard.press("Control+z");
      assert.deepEqual(await state(), both);
      await btn("撤销上一步").click();
      assert.deepEqual(await state(), one);
      await p.keyboard.press("Control+z");
      assert.deepEqual(await state(), before);
      assert.equal(await revision(), initial);
    },
  );
  await check("日历草稿优先，撤回草稿后仍可撤销上次保存", async (p, btn) => {
    await btn("工作日历").click();
    const day = (d) => p.locator('.month button[title^="' + d + '"]');
    const first = day("2027-12-29"),
      second = day("2027-12-30");
    const prior = await first.getAttribute("title");
    await first.click();
    await btn("应用更改").click();
    await btn("撤销").waitFor();
    await second.click();
    assert.equal(await btn("撤销").isVisible(), false);
    await btn("撤销上一步").click();
    await btn("撤销").click();
    await p.locator(".toast").filter({ hasText: "撤销上次修改" }).waitFor();
    assert.equal(await first.getAttribute("title"), prior);
    await p.keyboard.press(await redoShortcut(p));
    await btn("撤销").waitFor();
    assert.notEqual(await first.getAttribute("title"), prior);
    await p.keyboard.press("Control+z");
    await btn("重做").waitFor();
    assert.equal(await first.getAttribute("title"), prior);
    await second.click();
    assert.equal(await btn("重做").count(), 0);
    await btn("应用更改").click();
    await p.locator(".calendarActions").waitFor({ state: "detached" });
  });
  await check(
    "已保存计划可单步重做，其他人先更新时拒绝重放",
    async (p, btn) => {
      const read = async () => ({
        ...(await db.one("SELECT revision, data FROM teams WHERE id='demo'")),
      });
      const before = await read();
      await btn("工作日历").click();
      await p.locator('.month button[title^="2027-12-24"]').click();
      await btn("应用更改").click();
      await btn("撤销").waitFor();
      const saved = await read();
      assert.notEqual(saved.data, before.data);
      await btn("项目排期").click();
      await p.keyboard.press("Control+z");
      await btn("重做").waitFor();
      assert.equal((await read()).data, before.data);
      await p.keyboard.press(await redoShortcut(p));
      await btn("撤销").waitFor();
      assert.deepEqual(await read(), {
        revision: saved.revision + 2,
        data: saved.data,
      });
      await btn("撤销上次修改").click();
      await btn("重做上次修改").click();
      await btn("撤销").waitFor();
      assert.deepEqual(await read(), {
        revision: saved.revision + 4,
        data: saved.data,
      });
      await btn("撤销").click();
      await btn("重做").waitFor();
      let other;
      await p.route("**/api/plan", async (route) => {
        if (route.request().postDataJSON().op === "save") {
          await recordVersion();
          other = await read();
        }
        await route.continue();
      });
      await p.keyboard.press(await redoShortcut(p));
      await p
        .locator(".toast")
        .filter({ hasText: /更新|版本/ })
        .waitFor();
      assert.equal(await btn("重做").count(), 0);
      assert.equal(await btn("重做上次修改").count(), 0);
      assert.ok(other);
      assert.deepEqual(await read(), other);
    },
  );
  await check("切换到相同版本号的工作组也不沿用重做", async (p, btn) => {
    await btn("工作日历").click();
    await p.locator('.month button[title^="2027-12-23"]').click();
    await btn("应用更改").click();
    await btn("撤销").click();
    await btn("重做").waitFor();
    await db.write(
      "UPDATE teams SET revision=(SELECT revision FROM teams WHERE id='demo') WHERE id='other'",
    );
    await p.locator(".top .team").click();
    await p.locator("dialog .listRow").filter({ hasText: "第二组" }).click();
    await p.waitForURL(/group=other/);
    assert.equal(await btn("重做上次修改").count(), 0);
    assert.ok(await btn("撤销上次修改").isDisabled());
  });
  await check("重做依赖变更需要重新确认，取消后不写入", async (p, btn) => {
    const read = () =>
      db.one("SELECT revision, data FROM teams WHERE id='demo'");
    const before = await read();
    await btn("特性树").click();
    await p.locator('[data-tree-id="bt0"] .childName').click();
    await btn("依赖").click();
    await p.getByLabel("添加前置项").selectOption("at0");
    await btn("保存").click();
    const impact = p
      .locator("dialog[open]")
      .filter({ has: p.locator(".impact") });
    await impact.getByRole("radio", { name: /仅保存原修改/ }).check();
    await btn("保留风险并保存").click();
    await btn("撤销").click();
    await btn("重做").click();
    await impact.waitFor();
    await btn("返回调整").click();
    await impact.waitFor({ state: "detached" });
    const canceled = await read();
    assert.equal(canceled.revision, before.revision + 2);
    assert.equal(canceled.data, before.data);
    assert.ok(await btn("重做上次修改").isEnabled());
  });
  await check(
    "排期和锁定一起保存前可取消，确认后不再提供无效撤销",
    async (p, btn) => {
      await p.locator('[data-rel-row="at0"] .childName').click();
      await p.getByLabel("工作量（人日）").fill("5");
      await btn("依赖").click();
      await p.getByLabel("锁定排期", { exact: true }).check();
      const prompts = [];
      p.on("dialog", async (d) => {
        prompts.push(d.message());
        if (prompts.length === 1) await d.dismiss();
        else await d.accept();
      });
      await btn("保存").click();
      assert.match(prompts[0] ?? "", /无法.*撤销/);
      assert.ok(await p.locator("dialog [data-draft]").count());
      await btn("保存").click();
      await p.locator(".toast").filter({ hasText: "已保存" }).waitFor();
      assert.equal(await btn("撤销").count(), 0);
      assert.equal(prompts.length, 2);
      await p.keyboard.press("Control+z");
      await p.locator('[data-rel-row="at0"] .childName').click();
      assert.equal(await p.getByLabel("工作量（人日）").inputValue(), "5");
      assert.ok(await p.getByLabel("工作量（人日）").isDisabled());
    },
  );
  async function recordVersion() {
    await db.write(`UPDATE teams SET revision=revision+1, data=data,
      history=json_array(json_object('by','甲','at',1000,'action','历史评审'))
      WHERE id='demo'`);
  }
  for (let i = 0; i < 52; i++) await recordVersion();
  await check("逐页加载历史，其他人保存后保留对比选择", async (p, btn) => {
    await btn("排期工具").click();
    await btn("查看历史版本").click();
    const left = p.locator(".versions select").first();
    await left.waitFor();
    assert.equal(await left.locator("option").count(), 50);
    await btn("加载更早版本").click();
    await left.locator('option[value="1"]').waitFor({ state: "attached" });
    await left.selectOption("1");
    await p.locator(".versionDiff").waitFor();
    const revision = (
      await db.one("SELECT revision FROM teams WHERE id='demo'")
    ).revision;
    await recordVersion();
    await left
      .locator('option[value="' + (revision + 1) + '"]')
      .waitFor({ state: "attached" });
    assert.equal(await left.inputValue(), "1");
    assert.equal(await left.locator("option").count(), revision + 1);
    assert.equal(await btn("加载更早版本").count(), 0);
  });
  await check("组备份预览与数据分离，错误文件清除旧确认", async (p, btn) => {
    const current = await db.one(
      "SELECT data, revision FROM teams WHERE id='demo'",
    );
    const backup = { version: 1, data: JSON.parse(current.data) };
    backup.data.projects[0].name = "验证恢复";
    await p.locator(".top .user").click();
    const input = p.locator('dialog input[accept=".json"]');
    const choose = (value) =>
      input.setInputFiles({
        name: "backup.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(value)),
      });
    await choose(backup);
    await btn("确认覆盖").waitFor();
    await choose({ version: 2, data: backup.data });
    await p.getByText("无效的时序数据文件").waitFor();
    const cleared = !(await btn("确认覆盖").isVisible());
    await choose(backup);
    const saved = p.waitForResponse(
      (r) => r.request().postDataJSON()?.op === "save",
    );
    await btn("确认覆盖").click();
    const response = await saved;
    assert.equal(response.status(), 200);
    assert.ok(cleared, "无效文件仍能触发上次覆盖");
    const next = await db.one(
      "SELECT data, revision FROM teams WHERE id='demo'",
    );
    assert.equal(next.revision, current.revision + 1);
    assert.deepEqual(JSON.parse(next.data), backup.data);
    await btn("撤销").click();
    await p.locator(".toast").filter({ hasText: "撤销上次修改" }).waitFor();
    assert.equal(await btn("重做").count(), 0);
    assert.equal(await btn("重做上次修改").count(), 0);
  });
  await check(
    "慢速读取的年度文件不能覆盖随后编辑的其他年份",
    async (p, btn) => {
      await btn("工作日历").click();
      await p.evaluate(() => {
        File.prototype.text = () =>
          new Promise((resolve) => {
            window.finishRead = () =>
              resolve(
                "date,type\n" +
                  Array.from(
                    { length: 365 },
                    (_, i) =>
                      new Date(Date.UTC(2027, 0, i + 1))
                        .toISOString()
                        .slice(0, 10) + ",work",
                  ).join("\n"),
              );
          });
      });
      await p.locator('input[accept=".csv"]').setInputFiles({
        name: "2027.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("date,type"),
      });
      await p.waitForFunction(() => !!window.finishRead);
      await btn("下一年").click();
      const day = p.locator('.month button[title^="2028-01-04"]');
      await day.click();
      const title = await day.getAttribute("title");
      await p.evaluate(async () => {
        window.finishRead();
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r(true))),
        );
      });
      assert.equal(await day.getAttribute("title"), title);
    },
  );
  await check("提交中按撤回不能改写待确认的波形草稿", async (p, btn) => {
    const gate = Promise.withResolvers();
    await p.route("**/api/plan", async (route) => {
      if (route.request().postDataJSON().op !== "save") return route.continue();
      await gate.promise;
      await route.fulfill({ status: 400, json: { error: "模拟校验失败" } });
    });
    await p.locator('[data-rel-row="at1"] .childName').click();
    const amount = p.locator("dialog .waveInput input");
    await amount.fill("0.25");
    await amount.blur();
    await btn("撤销调整").waitFor();
    const sent = p.waitForRequest(
      (r) => r.url().endsWith("/api/plan") && r.postDataJSON().op === "save",
    );
    try {
      await btn("保存").click();
      await sent;
      await p.keyboard.press("Control+z");
    } finally {
      gate.resolve();
    }
    await p.locator("dialog .saveFailure").waitFor();
    assert.equal(await amount.inputValue(), "0.25");
    await btn("撤销调整").click();
    assert.notEqual(await amount.inputValue(), "0.25");
  });
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
