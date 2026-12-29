import { signIn, adminCookie } from "../session-client.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const errors = [];
  const api = async (op, body = {}) => {
    const r = await fetch(url + "/api/plan", {
      method: "POST",
      headers: {
        origin: url,
        cookie: await adminCookie(server),
        "content-type": "application/json",
        "x-shixu": "1",
      },
      body: JSON.stringify({
        op,
        group: "demo",
        resources: true,
        featureTree: true,
        dependencyTree: true,
        planning: true,
        ...body,
      }),
    });
    const result = await r.json();
    assert.ok(r.ok, op + " " + (result.error ?? r.status));
    return result;
  };
  for (const width of [320, 390, 1280]) {
    const phone = width < 680;
    const page = await browser.newPage({
      viewport: { width, height: phone ? 680 : 800 },
      hasTouch: phone,
      isMobile: phone,
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(7000);
    const press = async (el) => {
      if (phone) return el.tap();
      await el.focus();
      await page.keyboard.press("Enter");
    };
    const button = (name) => page.getByRole("button", { name, exact: true });
    const row = (name) => page.locator(".mineEntry").filter({ hasText: name });
    await signIn(page, server);
    await page.goto(url + "/?group=demo&project=alpha&view=mine");
    if (width === 320) {
      await page.getByText("账号尚未关联成员").waitFor();
      const state = await api("read");
      await api("bind", {
        revision: state.revision,
        account: state.me.id,
        person: "p2",
      });
    }
    await press(button("全部"));
    for (const name of [
      "登录与鉴权",
      "设备注册服务",
      "消息推送接入",
      "车控接口定义",
    ])
      await row(name).waitFor();
    assert.equal(await page.locator(".mineEntry").count(), 4);
    await page.getByLabel("个人时间轴日期").fill("2027-01-11");
    await page
      .locator(".mineSummary")
      .filter({ hasText: "超载 1 人日" })
      .waitFor();
    assert.equal(await page.locator(".mineEntry").count(), 3);
    assert.match(await row("设备注册服务").innerText(), /0.5 人日/);
    await press(button("下一天"));
    assert.equal(await row("登录与鉴权").count(), 0);
    await press(button("上一天"));
    await row("登录与鉴权").waitFor();
    if (phone) {
      const first = await page.locator(".mineEntry").first().boundingBox();
      const dock = await page.locator(".top nav").boundingBox();
      assert.ok(first.y + first.height <= dock.y, "首项被底部导航遮挡");
      await press(button("个人时间轴与日负荷"));
    }
    await page.locator(".mineWave .loadWave").waitFor();
    await press(button("下一周"));
    await press(button("上一周"));
    await press(page.getByRole("button", { name: /^2027-01-12 · 已安排/ }));
    await row("设备注册服务").waitFor();
    assert.equal(await row("登录与鉴权").count(), 0);
    const timeline = page.locator(".mineTracks");
    await timeline.filter({ hasText: "登录与鉴权" }).waitFor();
    await press(row("设备注册服务"));
    const dialog = page.getByRole("dialog", { name: "任务详情" });
    await dialog.filter({ hasText: "设备注册服务" }).waitFor();
    if (phone) {
      if (width === 320) {
        await press(button("确认开工"));
        await dialog.getByLabel("剩余工作量（人日）").fill("1.75");
      } else {
        assert.equal(
          await dialog.getByLabel("剩余工作量（人日）").inputValue(),
          "1.75",
        );
        await press(button("撤回反馈"));
      }
      await press(button("保存反馈"));
      await dialog.waitFor({ state: "hidden" });
      await row("设备注册服务")
        .filter({ hasText: width === 320 ? "剩余 1.75 人日" : "执行 · 未开始" })
        .waitFor();
    } else {
      await press(dialog.getByRole("button", { name: "关闭", exact: true }));
    }
    assert.equal(new URL(page.url()).searchParams.get("view"), "mine");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    if (width === 1280) {
      const { revision, data } = await api("read");
      data.projects[1].features[0].tasks[0].start = "2027-01-21";
      await api("save", { revision, data, action: "改期测试" });
      await row("设备注册服务").waitFor({ state: "detached" });
      await press(button("全部"));
      await row("设备注册服务").filter({ hasText: "2027-01-21" }).waitFor();
      await press(row("设备注册服务"));
      await press(button("确认开工"));
      await dialog.getByLabel("剩余工作量（人日）").fill("2.5");
      await press(button("保存反馈"));
      await dialog.waitFor({ state: "hidden" });
      await row("设备注册服务").filter({ hasText: "剩余 2.5 人日" }).waitFor();
      await press(row("设备注册服务"));
      await press(button("报告阻塞"));
      await dialog.getByLabel("反馈说明").fill("等待联调环境");
      await press(button("保存反馈"));
      await dialog.waitFor({ state: "hidden" });
      await press(button("风险"));
      await row("设备注册服务").filter({ hasText: "等待联调环境" }).waitFor();
      await press(row("设备注册服务"));
      await press(button("申请完成"));
      await press(button("保存反馈"));
      await dialog.waitFor({ state: "hidden" });
      await press(button("执行反馈"));
      await press(button("待验收"));
      await press(row("设备注册服务"));
      await press(button("确认验收"));
      await dialog.waitFor({ state: "hidden" });
      await press(button("返回个人任务"));
      await press(button("已完成"));
      await row("设备注册服务").waitFor();
      const changed = await api("read");
      changed.data.projects[2].overheads = [
        {
          id: "care",
          owner: "p2",
          name: "项目看护",
          scope: "project",
          mode: "rate",
          rate: 0.2,
        },
      ];
      await api("save", {
        revision: changed.revision,
        data: changed.data,
        action: "登记公共投入",
      });
      await press(button("公共投入"));
      await press(row("项目看护"));
      const overhead = page.getByRole("dialog", { name: "编辑公共投入" });
      await overhead.filter({ hasText: "移动端互联" }).waitFor();
      assert.equal(await button("保存反馈").count(), 0);
      await press(overhead.getByRole("button", { name: "取消", exact: true }));
      await press(row("项目看护"));
      await press(overhead.getByRole("button", { name: "登记实际投入" }));
      const ledger = page.getByRole("dialog", { name: "项目看护" });
      await ledger.getByLabel("实际人日").fill("0.2");
      await press(ledger.getByRole("button", { name: "确认实际投入" }));
      await ledger.getByRole("button", { name: "更新实际投入" }).waitFor();
      assert.equal(
        (await api("read")).work.ledger.at(-1).project,
        changed.data.projects[2].id,
      );
      await press(ledger.getByRole("button", { name: "关闭", exact: true }));
    }
    if (width === 1280) {
      const { data, revision } = await api("read");
      const ids = ["front", "back" + "x".repeat(68)];
      const longName = "interface" + "W".repeat(56);
      data.projects[0].rootTasks = [...ids, "long"].map((id) => ({
        id,
        name: id === "long" ? longName : "同名验收",
        owner: "p2",
        start: "2027-01-11",
        days: 1,
        rate: 0.5,
      }));
      await api("save", {
        revision,
        data,
        action: "同名任务核对",
        dualDelivery: true,
      });
      await page.setViewportSize({ width: 320, height: 720 });
      await page.getByLabel("个人时间轴日期").fill("2027-01-11");
      await button("个人时间轴与日负荷").click();
      for (const id of ids) {
        const label = "同名验收 · 编号 " + id;
        await timeline.getByText(label, { exact: false }).waitFor();
        await row(label).click();
        await dialog.getByText(label, { exact: true }).waitFor();
        await button("关闭详情").click();
      }
      await page.goto(url + "/?group=demo&project=alpha&view=review");
      for (const [query, label] of [
        ["back", "同名验收 · 编号 " + ids[1]],
        ["interface", longName],
      ]) {
        await page.getByLabel("搜索特性或公共投入").fill(query);
        const matches = page.locator(".rvRow");
        await matches.getByText(label, { exact: true }).click();
        assert.equal(await matches.count(), 1);
        for (const width of [320, 390, 1280]) {
          await page.setViewportSize({ width, height: 720 });
          await matches.getByRole("button", { name: "登记实际投入" }).click();
          const ledger = page.getByRole("dialog", { name: label, exact: true });
          await ledger.locator(".workLedger[open]").waitFor();
          assert.ok(
            await ledger.evaluate((el) => {
              const close = el
                .querySelector("header button")
                .getBoundingClientRect();
              return (
                el.scrollWidth <= el.clientWidth + 1 &&
                el.scrollLeft === 0 &&
                close.right <= el.getBoundingClientRect().right &&
                document.documentElement.scrollWidth <= innerWidth
              );
            }),
            width + "px 长标题应折行，关闭按钮应在弹窗内",
          );
          await ledger
            .getByRole("button", { name: "关闭", exact: true })
            .click();
          await ledger.waitFor({ state: "hidden" });
        }
      }
    }
    await page.close();
    console.log(width + "px 个人任务页面通过");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
