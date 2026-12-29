import { signIn } from "../session-client.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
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
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const errors = [],
    requests = [];
  async function open(width) {
    const page = await browser.newPage({
      viewport: { width, height: width <= 430 ? 844 : 940 },
      isMobile: width <= 430,
      hasTouch: width <= 430,
    });
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith(url + "/")) return route.continue();
      requests.push(u);
      return route.abort();
    });
    await signIn(page, server);
    await page.goto(url);
    return page;
  }
  const btn = (p, name) => p.getByRole("button", { name, exact: true });
  const doc = (p) =>
    p.locator(".mdEditor .ProseMirror[contenteditable=true]").first();
  const position = (trigger) =>
    trigger.evaluate(async (button) => {
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      const dialog = button.closest("dialog");
      return (
        button.getBoundingClientRect().top - dialog.getBoundingClientRect().top
      );
    });
  const checkReturn = async (trigger, before) => {
    const after = await position(trigger);
    assert.ok(
      Math.abs(after - before) <= 2,
      `返回表单后入口应留在原处，原先 ${before}px，返回后 ${after}px`,
    );
    assert.ok(
      await trigger.evaluate((button) => document.activeElement === button),
    );
  };
  const task = async (p) => {
    await p.locator("button.childName").first().click();
    await p
      .locator("dialog")
      .getByRole("button", { name: /^特性描述/ })
      .click();
    await doc(p).waitFor();
  };
  const save = async (p) => {
    await btn(p.locator("dialog"), "保存").click();
    await p.locator("dialog[open]").waitFor({ state: "hidden" });
  };
  const read = (p) =>
    p.evaluate(async () => {
      const r = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json", "x-shixu": "1" },
        body: JSON.stringify({ op: "read", group: "demo" }),
      });
      const s = await r.json();
      return {
        revision: s.revision,
        description: s.data.projects[0].features[0].tasks[0].description,
      };
    });
  const shot = async (p, name) => {
    if (process.env.DESCRIPTION_SCREENSHOTS)
      await p.screenshot({ path: "work/md-" + name + ".png" });
  };
  const p = await open(1440);
  await task(p);
  const before = await read(p);
  await doc(p).click();
  await p.keyboard.type("a");
  await p.locator("dialog form[data-draft]").waitFor({ state: "attached" });
  await p.keyboard.press("Backspace");
  await p.locator("dialog form[data-draft]").waitFor({ state: "detached" });
  await btn(p.locator("dialog"), "关闭").click();
  await p.locator("dialog[open]").waitFor({ state: "hidden" });
  await task(p);
  await doc(p).click();
  await p.keyboard.type("/");
  await p
    .locator(".milkdown-slash-menu:visible")
    .getByText("标题 1", { exact: true })
    .first()
    .waitFor();
  await shot(p, "slash");
  const slash = p.locator(".milkdown-slash-menu:visible");
  const fitsMenu = async () => {
    const menu = await slash.boundingBox();
    const pane = await p.locator(".mdWriting").boundingBox();
    assert.ok(
      menu.y + menu.height <= pane.y + pane.height + 1,
      "命令菜单底部被截断",
    );
    assert.ok(
      await slash
        .locator(".menu-groups")
        .evaluate(
          (el) =>
            el.scrollHeight > el.clientHeight &&
            getComputedStyle(el).overflowY === "auto",
        ),
    );
  };
  await fitsMenu();
  await p
    .locator(".mdEditor")
    .evaluate((el) => el.style.setProperty("--doc-height", "300px"));
  await fitsMenu();
  await p
    .locator(".mdEditor")
    .evaluate((el) => el.style.removeProperty("--doc-height"));
  await p.keyboard.press("Escape");
  await p.keyboard.press("Backspace");
  const session = await p.context().newCDPSession(p);
  await session.send("Input.imeSetComposition", {
    text: "ce shi",
    selectionStart: 6,
    selectionEnd: 6,
  });
  await session.send("Input.insertText", { text: "测试中文输入" });
  await btn(p, "源码").click();
  const source = p.locator(".mdEditor textarea");
  assert.match(await source.inputValue(), /测试中文输入/);
  const sample =
    "## 需求目标\n\n用户可以查看 **原计划** 和当前交期。\n\n### 验收标准\n\n* [x] 已完成\n* [ ] 待核对\n\n| 项目 | 时间 |\n| --- | --- |\n| 交期 | 周五 |\n\n![示例](https://example.org/image.png)\n\n<script>throw 1</script>\n";
  await source.fill(sample);
  await btn(p, "文档").click();

  await doc(p).locator("table:visible").first().waitFor();
  await shot(p, "desktop");
  await btn(p, "展开编辑器").click();
  const fitsScreen = async (page) => {
    const footer = await btn(page, "返回表单").boundingBox();
    assert.ok(
      footer && footer.y + footer.height <= page.viewportSize().height,
      "展开时底部操作须在视口内",
    );
  };
  await shot(p, "expanded");
  await fitsScreen(p);
  await p.keyboard.press("Escape");
  await btn(p, "展开编辑器").waitFor();
  await btn(p, "预览").click();
  assert.equal(await p.locator(".mdPreview img, .mdPreview script").count(), 0);
  assert.equal(await p.locator(".mdPreview table").count(), 1);
  await p
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: url });
  await btn(p, "复制工单草稿").click();
  assert.equal(
    await p.evaluate(() => navigator.clipboard.readText()),
    "# 账号体系设计\n\n" + sample,
  );
  await btn(p, "源码").click();
  assert.equal(await source.inputValue(), sample);
  assert.deepEqual(await read(p), before);
  await btn(p, "文档").click();
  await doc(p).waitFor();
  await save(p);
  assert.equal((await read(p)).description, sample);
  await p.reload();
  await task(p);
  await doc(p).locator("h2").click();
  await p.keyboard.press("End");
  await p.keyboard.insertText("修订");
  await save(p);
  const after = await read(p);
  assert.match(after.description, /需求目标修订/);
  assert.ok(after.description.includes("* [x] 已完成"));
  console.log("document, source, preview, exact round trip, immediate save OK");
  for (const width of [390, 320, 430]) {
    const m = await open(width);
    await m.locator("button.childName").first().tap();
    const tab = m.locator("dialog").getByRole("button", { name: /^特性描述/ });
    const dialog = m.locator("dialog[open]");
    const scroll = await dialog.evaluate((el) => {
      el.scrollTop = 180;
      return el.scrollTop;
    });
    assert.ok(scroll > 0);
    const entry = await position(tab);
    const openPinned = async () => {
      const box = await tab.boundingBox();
      await m.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await dialog.locator(".mdExpanded").waitFor();
    };
    const backToDraft = async () => {
      await checkReturn(tab, entry);
      assert.equal(await dialog.evaluate((el) => el.scrollTop), scroll);
      assert.equal(
        await btn(dialog, "投入排期").getAttribute("aria-pressed"),
        "true",
      );
    };
    await openPinned();
    await doc(m).waitFor();

    await fitsScreen(m);
    await shot(m, "full" + width);
    for (const selector of ["html", "dialog[open]", ".mdEditor"])
      assert.ok(
        await m
          .locator(selector)
          .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
        selector + " overflows at " + width,
      );
    await btn(m, "源码").tap();
    assert.equal(
      await m.locator(".mdEditor textarea").inputValue(),
      after.description,
    );
    await btn(m, "文档").tap();
    await doc(m).locator("h2").tap();
    await m.keyboard.press("End");
    await m.keyboard.insertText("手机草稿");
    await btn(m, "源码").tap();
    assert.match(
      await m.locator(".mdEditor textarea").inputValue(),
      /手机草稿/,
    );
    await btn(m, "收起编辑器").tap();
    await backToDraft();
    await openPinned();
    await btn(m, "源码").tap();
    assert.match(
      await m.locator(".mdEditor textarea").inputValue(),
      /手机草稿/,
    );
    await btn(m, "返回表单").tap();
    await backToDraft();
    await openPinned();
    await m.keyboard.press("Escape");
    await backToDraft();
    await btn(m, "取消").tap();
    await m.close();
  }
  assert.deepEqual(await read(p), after);
  await task(p);
  await btn(p, "源码").click();
  await source.fill("测试".repeat(5001));
  assert.ok(await btn(p.locator("dialog"), "保存").isDisabled());
  await source.fill("## 旧标题");
  await btn(p, "文档").click();
  await doc(p).locator("h2").click();
  await p.keyboard.press("End");
  await p.keyboard.insertText("未提交");
  const other = await open(1270);
  await task(other);
  await btn(other, "源码").click();
  await other.locator(".mdEditor textarea").fill("## 另一位成员");
  await save(other);
  await p.locator(".draftReview").waitFor();
  assert.ok((await doc(p).textContent()).includes("未提交"));
  await btn(p, "Markdown 描述 · 采用最新值").click();
  await doc(p).getByText("另一位成员", { exact: true }).waitFor();
  await btn(p, "取消").click();
  await p.getByTitle("查看或编辑汇总节点").first().click();
  await doc(p).click();
  await p.keyboard.insertText("汇总描述");
  await btn(p, "展开编辑器").click();
  await fitsScreen(p);
  await btn(p, "返回表单").click();
  await save(p);
  await p.getByTitle("查看或编辑汇总节点").first().click();
  await doc(p).getByText("汇总描述", { exact: true }).waitFor();
  await btn(p, "取消").click();
  await btn(p, "新建特性").click();
  const dialog = p.getByRole("dialog");
  await btn(dialog, "特性描述").click();
  await doc(p).click();
  await p.keyboard.insertText("说明草稿");
  await btn(dialog, "汇总节点").click();
  const title = dialog.locator('input[maxlength="80"]').first();
  await title.fill("验收汇总");
  await title.blur();
  const undo = btn(dialog, "撤销草稿修改");
  await undo.click();
  assert.equal(await title.inputValue(), "");
  await btn(dialog, "重做草稿修改").click();
  assert.equal(await title.inputValue(), "验收汇总");
  await btn(dialog, "执行项").click();
  assert.equal(await undo.count(), 0);
  await doc(p).getByText("说明草稿", { exact: true }).waitFor();
  await doc(p).click();
  await p.keyboard.press("End");
  await p.keyboard.type("X");
  await p.keyboard.press("ControlOrMeta+z");
  assert.equal(await doc(p).textContent(), "说明草稿");
  assert.equal(await title.inputValue(), "验收汇总");
  console.log(
    "length, simultaneous edits, adopting remote text and summary OK",
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  console.log("phone widths, cancel and no external loads OK");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
