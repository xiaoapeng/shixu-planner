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
  for (const width of [320, 390, 1280]) {
    const phone = width < 680;
    const page = await browser.newPage({
      viewport: { width, height: phone ? 620 : 720 },
      hasTouch: phone,
      isMobile: phone,
    });
    page.setDefaultTimeout(4000);
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page, server);
    await page.goto(url + "/?group=demo&project=alpha&view=workload");
    const button = (name) => page.getByRole("button", { name, exact: true });
    const press = (el) => (phone ? el.tap() : el.click());
    await press(button("人员时间轴"));
    await page.getByLabel("人力开始日期").fill("2027-01-04");
    const member = page
      .locator("button.memberCell")
      .filter({ hasText: "周宁" });
    await member.waitFor();
    const visible = async (el, label) => {
      const box = await el.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        const scroller = node.closest(".loadScroll");
        const top = Math.max(
          0,
          scroller.querySelector(".loadDates").getBoundingClientRect().bottom,
        );
        const nav = document.querySelector(".top nav");
        const bottom = Math.min(
          window.innerHeight,
          scroller.getBoundingClientRect().bottom,
          getComputedStyle(nav).position === "fixed"
            ? nav.getBoundingClientRect().top
            : Infinity,
        );
        return { y: rect.y, end: rect.bottom, top, bottom };
      });
      assert.ok(
        box.y >= box.top - 1 && box.end <= box.bottom + 1,
        label + " " + JSON.stringify(box),
      );
    };
    if (phone) {
      await member.evaluate((el) =>
        window.scrollBy(
          0,
          el.getBoundingClientRect().bottom -
            document.querySelector(".top nav").getBoundingClientRect().top +
            4,
        ),
      );
      await visible(member, "点击前成员");
      const box = await member.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    } else {
      await member.focus();
      await page.keyboard.press("Enter");
    }
    const slot = page.getByRole("button", {
      name: /2027-01-11 · 周宁 · 剩余可用/,
    });
    await slot.waitFor();
    await visible(member, "展开后成员");
    await visible(slot, "展开后的余量行");
    await press(slot);
    const status = page.locator('.loadScroll [role="status"]');
    await status.waitFor();
    assert.match(await status.innerText(), /2027-01-11.*周宁.*超载 1/);
    await visible(status, "选中日明细");
    const task = page
      .locator(".staffLane button.memberCell")
      .filter({ hasText: "设备注册服务" });
    await task.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const y = (await task.boundingBox()).y;
    await press(task);
    const dialog = page.locator("dialog[open]");
    await dialog.waitFor();
    assert.equal(
      await dialog.locator('input[maxlength="80"]').first().inputValue(),
      "设备注册服务",
    );
    await press(dialog.getByRole("button", { name: "取消", exact: true }));
    await dialog.waitFor({ state: "hidden" });
    assert.equal(
      new URL(page.url()).searchParams.get("view"),
      "workload",
      "关闭任务后应留在人力管理",
    );
    assert.equal(new URL(page.url()).searchParams.get("project"), "beta");
    assert.equal(await member.getAttribute("aria-expanded"), "true");
    assert.equal(await slot.getAttribute("aria-pressed"), "true");
    assert.ok(
      Math.abs((await task.boundingBox()).y - y) < 3,
      "关闭后丢失任务位置",
    );
    await press(
      page
        .locator(".staffLane .assigned")
        .and(page.getByRole("button", { name: /设备注册服务.*2027-01-11/ })),
    );
    await page.locator(".sheet .highlight").first().waitFor();
    await page.close();
    console.log(width + "px member expansion, capacity and edit return OK");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
