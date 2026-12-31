import assert from "node:assert/strict";
import { once } from "node:events";
import { mock } from "node:test";
import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const instant = new Date("2027-01-12T04:00:00Z");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
mock.timers.enable({ apis: ["Date"], now: instant.getTime() });
try {
  for (const width of [1280, 320]) {
    const db = connect(":memory:");
    const server = makeServer(db);
    const phone = width < 680;
    const page = await browser.newPage({
      viewport: { width, height: 760 },
      hasTouch: phone,
      isMobile: phone,
    });
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const origin = "http://127.0.0.1:" + server.address().port;
      const url = origin + "/?group=demo&project=alpha&view=";
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.setDefaultTimeout(4000);
      await page.clock.setFixedTime(instant);
      await signIn(page, server);
      async function api(op, args = {}) {
        const r = await page.request.post(origin + "/api/plan", {
          headers: { origin, "x-shixu": "1" },
          data: {
            op,
            group: "demo",
            resources: true,
            featureTree: true,
            dependencyTree: true,
            planning: true,
            dualDelivery: true,
            ...args,
          },
        });
        const result = await r.json();
        assert.ok(r.ok(), op + " " + result.error);
        return result;
      }
      const { revision, me } = await api("read");
      await api("bind", { account: me.id, revision, person: "p2" });
      const row = (name) =>
        page.locator(".mineEntry").filter({ hasText: name });
      const btn = (name) => page.getByRole("button", { name, exact: true });
      async function press(el) {
        if (phone) return el.tap();
        await el.focus();
        await page.keyboard.press("Enter");
      }
      const day = page.getByLabel("个人时间轴日期");
      const date = page.getByLabel("投入日期");
      const amount = page.getByLabel("实际人日");
      const ledger = page.locator(".workLedger");
      const open = async (name) => {
        await press(row(name));
        await press(ledger.locator("> summary"));
      };
      await page.goto(url + "mine");
      await day.fill("2027-01-11");
      await open("消息推送接入");
      assert.equal(await date.inputValue(), "2027-01-11");
      await press(btn("填入当日计划 0.5 人日"));
      const confirm = btn("确认实际投入");
      assert.match(await confirm.innerText(), /2027-01-11\s*·\s*0.5 人日/);
      await press(confirm);
      await ledger
        .getByRole("status")
        .filter({ hasText: /2027-01-11.*0.5 人日/ })
        .waitFor();
      const saved = await api("read");
      assert.deepEqual(
        saved.work.ledger.map(({ task, day, days }) => [task, day, days]),
        [["ft0", "2027-01-11", 0.5]],
      );
      await press(btn("关闭详情"));
      assert.equal(await day.inputValue(), "2027-01-11");
      if (phone) await press(page.locator(".mineToggle"));
      const cell = page
        .locator(".mineTracks button")
        .filter({ hasText: "消息推送接入" })
        .locator('[data-date="2027-01-12"]');
      if (phone) await cell.tap();
      else await cell.click();
      await press(ledger.locator("> summary"));
      assert.equal(await date.inputValue(), "2027-01-12");
      assert.equal(await amount.inputValue(), "");
      await press(btn("关闭详情"));
      if (phone) await press(page.locator(".mineToggle"));
      assert.equal(await day.inputValue(), "2027-01-11");
      await open("消息推送接入");
      assert.equal(await amount.inputValue(), "0.5");
      assert.ok(await btn("更新实际投入").isDisabled());
      await press(btn("关闭详情"));
      assert.match(await row("设备注册服务").innerText(), /当日超载/);
      await press(btn("下一天"));
      assert.match(
        await page.locator(".mineSummary").innerText(),
        /今日安排 1 人日.*可用 1 人日/s,
      );
      assert.doesNotMatch(
        await row("设备注册服务").innerText(),
        /当日超载|人力超载/,
      );
      await press(page.getByText("其他 4 天超载", { exact: true }));
      await press(
        page
          .locator(".mineOtherDays")
          .getByRole("button", { name: /2027-01-14.*超载/ }),
      );
      assert.equal(await day.inputValue(), "2027-01-14");
      await open("设备注册服务");
      assert.equal(await date.inputValue(), "");
      assert.ok(await confirm.isDisabled());
      assert.match(await ledger.innerText(), /2027-01-14.*(晚于今天|未来)/);
      await date.fill("2027-01-09");
      await amount.fill("0.25");
      await press(ledger.locator("> summary"));
      await press(ledger.locator("> summary"));
      assert.equal(await date.inputValue(), "2027-01-09");
      assert.equal(await amount.inputValue(), "0.25");
      assert.ok(await btn("报告阻塞").isDisabled());
      await press(btn("取消输入"));
      await press(btn("报告阻塞"));
      const note = page.getByLabel("反馈说明");
      await note.fill("等待接口联调");
      await press(btn("确认开工"));
      assert.equal(await date.inputValue(), "2027-01-09");
      assert.equal(await note.inputValue(), "等待接口联调");
      assert.ok(await amount.isDisabled());
      await press(btn("取消"));
      await press(btn("放弃修改"));
      const { data } = saved;
      data.projects[0].overheads = [
        {
          id: "care",
          name: "项目看护",
          owner: "p2",
          scope: "custom",
          from: "2027-01-11",
          to: "2027-01-11",
          mode: "rate",
          rate: 0.2,
        },
      ];
      const withCare = await api("save", {
        revision: saved.revision,
        data,
        action: "登记公共投入",
      });
      await day.fill("2027-01-11");
      await press(row("项目看护"));
      await press(btn("登记实际投入"));
      assert.equal(await date.inputValue(), "2027-01-11");
      await press(btn("关闭"));
      await press(btn("全部"));
      await open("设备注册服务");
      assert.equal(await date.inputValue(), "2027-01-12");
      await press(btn("关闭详情"));
      for (const [view, count] of [
        ["", 6],
        ["tree", 5],
      ]) {
        await page.goto(url + view);
        const button = page.locator(".sheet .toolbar .warning");
        await button.waitFor();
        assert.match(
          await button.innerText(),
          new RegExp("本项目冲突\\s*" + count + "\\s*项"),
        );
        await press(button);
        const dialog = page.locator("dialog[open]");
        assert.match(
          await dialog.innerText(),
          new RegExp("本项目冲突\\s*" + count + "\\s*项"),
        );
        assert.match(await dialog.innerText(), /3 名成员/);
        assert.match(await dialog.innerText(), /8 人次/);
        if (view === "")
          assert.match(await dialog.innerText(), /5 个执行项.*1 项公共投入/);
        assert.ok(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        );
      }
      assert.equal((await api("read")).revision, withCare.revision);
      assert.deepEqual(errors, []);
      console.log(width + "px 补报、跨日超载、未来日、手选日期与冲突统计通过");
    } finally {
      await page.close();
      server.closeAllConnections();
      server.close();
      db.close();
    }
  }
} finally {
  mock.timers.reset();
  await browser.close();
}
