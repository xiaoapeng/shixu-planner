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
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const errors = [];
  for (const width of [320, 1280]) {
    const mobile = width === 320;
    const page = await browser.newPage({
      viewport: { width, height: 680 },
      hasTouch: mobile,
      isMobile: mobile,
    });
    page.setDefaultTimeout(4000);
    page.on("pageerror", (e) => errors.push(e.message));
    const press = (el) => (mobile ? el.tap() : el.click());
    await signIn(page, server);
    await page.goto(url + "/?group=demo&project=alpha&view=workload");
    await press(page.getByRole("button", { name: /全组冲突 8 人次/ }));
    const dialog = page.locator("dialog[open]");
    const cards = dialog.locator(".conflict");
    const card = cards.filter({ hasText: "周宁" });
    await card.first().waitFor();
    assert.equal(await cards.count(), 3);
    assert.equal(await card.count(), 1);
    assert.match(await card.innerText(), /4 天/);
    assert.match(await card.innerText(), /需协调 2.5 人日/);
    assert.equal(
      await card.getByText("设备注册服务", { exact: true }).count(),
      1,
    );
    const fits = async () =>
      assert.ok(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
    await fits();
    await press(card.getByText("逐日明细", { exact: true }));
    const day = card.getByLabel("冲突日期");
    assert.equal(await day.inputValue(), "2027-01-11");
    assert.equal(await day.locator("option").count(), 4);
    assert.match(await card.innerText(), /已安排 2 人日/);
    await day.selectOption("2027-01-14");
    assert.doesNotMatch(await card.innerText(), /登录与鉴权/);
    await fits();
    await press(card.getByRole("button", { name: /设备注册服务/ }));
    await dialog.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).searchParams.get("project"), "beta");
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log("320px 及桌面冲突卡片按成员和特性合并、逐日核对及跨项目定位通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
