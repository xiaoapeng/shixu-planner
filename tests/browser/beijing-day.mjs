import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { signIn } from "../session-client.mjs";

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
  const ctx = await browser.newContext({ timezoneId: "America/New_York" });
  const page = await ctx.newPage();
  const filtered = await ctx.newPage();
  await signIn(page, server);
  await ctx.clock.install({ time: new Date("2027-01-04T15:59:40Z") });
  await ctx.clock.pauseAt(new Date("2027-01-04T15:59:58Z"));
  const url =
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha";
  await ctx.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.data?.projects) {
      const p = json.data.projects[0];
      p.features = p.features.slice(0, 1);
      p.features[0].tasks = p.features[0].tasks.slice(0, 2).map((t, index) => ({
        ...t,
        start: "2027-01-0" + (4 + index),
        days: 1,
      }));
    }
    await route.fulfill({ response, json });
  });
  for (const tab of [page, filtered]) {
    tab.setDefaultTimeout(3500);
    await tab.goto(url);
    await tab.locator('[data-rel-row="at0"]').waitFor();
  }
  const button = (name) => filtered.getByRole("button", { name, exact: true });
  await button("筛选").click();
  await button("已逾期").click();
  await button("完成筛选").click();
  const overdue = filtered.locator('[data-rel-row="at0"]');
  assert.equal(await overdue.count(), 0);
  const state = (id) =>
    page
      .locator('[data-rel-row="' + id + '"] .planState')
      .first()
      .textContent();
  const today = () => page.locator(".timeTicks .isToday").getAttribute("title");
  const line = () => page.locator(".todayLine").evaluate((el) => el.offsetLeft);
  assert.match(await state("at0"), /今日到期/);
  assert.match(await state("at1"), /待开始/);
  assert.match(await today(), /2027-01-04/);
  const left = await line();
  await page.locator('[data-rel-row="at1"] .childName').click();
  const draft = page.locator('dialog[open] input[maxlength="80"]').first();
  await draft.fill("跨日保留的草稿");
  await ctx.clock.fastForward(2500);
  assert.match(await state("at0"), /已逾期/);
  assert.match(await state("at1"), /今日到期/);
  assert.match(await today(), /2027-01-05/);
  assert.ok((await line()) > left);
  assert.equal(await draft.inputValue(), "跨日保留的草稿");
  await overdue.waitFor();
  assert.equal(await filtered.locator('[data-rel-row="at1"]').count(), 0);
  const origin = new URL(url).origin;
  async function api(op, args = {}) {
    const response = await page.request.post(origin + "/api/plan", {
      headers: { origin, "x-shixu": "1" },
      data: { op, group: "demo", ...args },
    });
    const result = await response.json();
    assert.ok(response.ok(), result.error);
    return result;
  }
  const { me, revision } = await api("read");
  await api("bind", { account: me.id, person: "p2", revision });
  const ledger = await browser.newContext();
  await ledger.clock.install({ time: new Date("2026-12-20T15:59:30Z") });
  await ledger.clock.pauseAt(new Date("2026-12-20T15:59:58Z"));
  async function details() {
    const tab = await ledger.newPage();
    await signIn(tab, server);
    await tab.goto(url + "&view=mine");
    await tab.getByRole("button", { name: "全部", exact: true }).click();
    await tab.locator(".mineEntry").filter({ hasText: "设备注册服务" }).click();
    return tab;
  }
  const untouched = await details(),
    manual = await details(),
    typing = await details();
  const open = (tab) => tab.locator(".workLedger > summary").click();
  const date = (tab) => tab.getByLabel("投入日期");
  await open(typing);
  await typing.getByLabel("实际人日").fill("0.65");
  await open(manual);
  await date(manual).fill("2026-12-17");
  async function review() {
    const tab = await ledger.newPage();
    await tab.goto(url + "&view=review");
    await tab.getByRole("button", { name: "登记项目交付" }).click();
    return tab.getByLabel("项目实际交付日");
  }
  const byDefault = await review();
  const selected = await review();
  await selected.fill("2026-12-16");
  await ledger.clock.fastForward(2600);
  assert.equal(await byDefault.inputValue(), "2026-12-21");
  assert.equal(await selected.inputValue(), "2026-12-16");
  await open(untouched);
  assert.equal(await date(untouched).inputValue(), "2026-12-21");
  assert.equal(await date(manual).inputValue(), "2026-12-17");
  assert.equal(await date(typing).inputValue(), "2026-12-20");
  await typing.getByRole("button", { name: "确认实际投入" }).click();
  await typing
    .getByRole("button", { name: "取消输入" })
    .waitFor({ state: "hidden" });
  assert.equal(
    (await api("read")).work.ledger.find((row) => row.task === "et0").day,
    "2026-12-20",
  );
  assert.equal(await date(typing).inputValue(), "2026-12-20");
  assert.match(
    await typing.locator(".workLedger").innerText(),
    /已确认 2026-12-20.*0.65 人日/,
  );
  await ledger.close();
  console.log(
    "BB05 北京时间零点更新交期状态、今日刻度、今日线和逾期筛选，保留草稿",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
