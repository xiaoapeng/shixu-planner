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
  const count = 2500;
  const slowUpload = process.env.SHIXU_SLOW_UPLOAD === "1";
  project.features = [];
  project.rootTasks = Array.from({ length: count }, (_, i) => ({
    id: "leaf" + i,
    name: "任务" + i,
    ...(slowUpload && { description: "联调".repeat(16) }),
    days: 1,
    rate: 1,
    owner: "",
    start: i === count - 1 ? "2027-01-06" : "2027-01-04",
  }));
  project.rootTasks.at(-1).predecessors = [
    { id: "leaf" + (count - 2), type: "FS", lag: 0 },
  ];
  data.projects = [project];
  data.calendar = {};
  const result = await handle(
    db,
    owner,
    {
      op: "save",
      group: "demo",
      revision,
      data,
      featureTree: true,
      planning: true,
      resources: true,
      dependencyTree: true,
      dualDelivery: true,
      phaseDependencies: true,
      phaseDeadlines: true,
    },
    "",
  );
  assert.equal(result.status, 200, (await result.json()).error);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.clock.install();
  await signIn(page, server);
  await page.goto(url);
  const last = page.locator('[data-rel-row="leaf2499"]');
  await last.waitFor({ state: "attached" });
  assert.equal(
    await last.evaluate((e) => getComputedStyle(e).contentVisibility),
    "auto",
  );
  const panel = page.locator(".sheet .scroll");
  const height = await panel.evaluate((e) => e.scrollHeight);
  const name = last.locator(".childName");
  await name.focus();
  await page
    .locator(".dependencyLines path")
    .first()
    .waitFor({ state: "attached" });
  assert.ok(
    await name.evaluate(
      (e) =>
        e === document.activeElement &&
        e.getBoundingClientRect().top < innerHeight,
    ),
  );
  assert.equal(await panel.evaluate((e) => e.scrollHeight), height);
  const toggle = page.locator(".axisTools .onlyTasks");
  for (let i = 0; i < 2; i++) {
    await toggle.click();
    assert.ok(
      await last.evaluate((e) => e.getBoundingClientRect().top < innerHeight),
    );
  }
  const bar = last.locator(".bar.editable");
  await bar.scrollIntoViewIfNeeded();
  const r = await bar.boundingBox();
  const x = r.x + r.width / 2,
    y = r.y + r.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + r.width + 5, y, { steps: 5 });
  const network = slowUpload ? await page.context().newCDPSession(page) : null;
  if (network) {
    await network.send("Network.enable");
    await network.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 15,
      downloadThroughput: -1,
      uploadThroughput: 16 * 1024,
    });
  }
  const saved = page.waitForResponse(
    (res) =>
      res.url().endsWith("/api/plan") &&
      res.request().postDataJSON()?.op === "save",
    { timeout: slowUpload ? 60000 : 6000 },
  );
  const started = Date.now();
  await page.mouse.up();
  const reply = await saved;
  assert.equal(reply.status(), 200);
  if (network) {
    const size = reply.request().postDataBuffer().length;
    console.log("限速上传", size, "字节", Date.now() - started, "毫秒");
    assert.ok(Date.now() - started > 15000);
    await network.detach();
  }
  const stored = JSON.parse((await read()).data).projects[0].rootTasks;
  assert.equal(stored.at(-1).start, "2027-01-07");
  assert.equal(stored.at(-2).start, "2027-01-04");
  const landscape = { width: 1024, height: 640 };
  const portrait = { width: 640, height: 1024 };
  const waitForPaint = () =>
    page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
  await page.setViewportSize(landscape);
  const editor = page.getByRole("dialog");
  // Pointer-down can remove focus before pointer-up. A change to the row's
  // paint containment in between can turn the activation into a row click.
  async function reopenFocusedRow() {
    assert.equal(
      await last.evaluate((row) => getComputedStyle(row).contentVisibility),
      "auto",
    );
    const rect = await name.boundingBox();
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2;
    for (let n = 0; n < 2; n++) {
      await page.mouse.click(x, y);
      await editor.waitFor();
      await page.keyboard.press("Escape");
      await editor.waitFor({ state: "hidden" });
      await waitForPaint();
      assert.ok(await name.evaluate((el) => el === document.activeElement));
    }
  }
  for (const size of [portrait, landscape, landscape]) {
    await name.scrollIntoViewIfNeeded();
    const before = await panel.evaluate((el) => el.scrollTop);
    const unchanged = page.viewportSize().width === size.width;
    // Simulate pointer activation in browsers that never focus the button.
    if (!unchanged)
      await name.evaluate((el) => {
        el.blur();
        el.addEventListener("mousedown", (event) => event.preventDefault(), {
          once: true,
        });
      });
    await name.click();
    await editor.waitFor();
    await page.setViewportSize(size);
    if (unchanged) await page.keyboard.press("Escape");
    else
      await editor.getByRole("button", { name: "取消", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    await waitForPaint();
    assert.ok(
      await name.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return (
          document.activeElement === el &&
          el.contains(
            document.elementFromPoint(
              r.left + r.width / 2,
              r.top + r.height / 2,
            ),
          )
        );
      }),
      "关闭弹窗后，触发按钮应可见且保有焦点",
    );
    if (unchanged)
      assert.equal(await panel.evaluate((el) => el.scrollTop), before);
  }
  await reopenFocusedRow();
  await page.mouse.move(1, 1);
  await panel.evaluate((el) => (el.scrollTop = 0));
  await page.locator('[data-rel-row="leaf0"] .childName').focus();
  let keyboardScroll = false;
  for (let i = 0; i < 45 && !keyboardScroll; i++) {
    const before = await panel.evaluate((el) => el.scrollTop);
    await page.keyboard.press("Tab");
    await waitForPaint();
    const focused = panel.locator(".childName:focus-visible");
    if (
      !(await focused.count()) ||
      before === (await panel.evaluate((el) => el.scrollTop))
    )
      continue;
    keyboardScroll = true;
    assert.equal(
      await focused.evaluate((el) => el.closest(".row").dataset.reading),
      "true",
    );
    assert.equal(await panel.locator(".datesRow .readingBand").count(), 1);
    await page.keyboard.press("Escape");
    await panel
      .locator(".datesRow .readingBand")
      .waitFor({ state: "detached" });
  }
  assert.ok(keyboardScroll);
  await page.setViewportSize({ width: 740, height: 640 });
  await page
    .locator(".subnav button")
    .filter({ hasText: "特性树" })
    .click({ timeout: 15000 });
  await page
    .locator('.tree [data-tree-id="leaf2499"]')
    .waitFor({ state: "attached" });
  await waitForPaint();
  assert.equal(
    await last.evaluate((e) => getComputedStyle(e).contentVisibility),
    "auto",
  );
  const treeHeight = await panel.evaluate((el) => el.scrollHeight);
  await last.scrollIntoViewIfNeeded();
  await waitForPaint();
  const side = last.locator(".side");
  const left = (await side.boundingBox()).x;
  assert.ok(
    await panel.evaluate((e) => {
      e.scrollLeft = 240;
      return e.scrollLeft > 0;
    }),
  );
  await waitForPaint();
  assert.equal((await side.boundingBox()).x, left);
  await name.focus();
  await page.keyboard.press("Enter");
  await editor.waitFor();
  await page.keyboard.press("Escape");
  await editor.waitFor({ state: "hidden" });
  await waitForPaint();
  assert.ok(
    await name.evaluate(
      (el) =>
        document.activeElement === el &&
        el.getBoundingClientRect().top < innerHeight,
    ),
  );
  assert.equal(await panel.evaluate((e) => e.scrollHeight), treeHeight);
  await reopenFocusedRow();
  const grip = await last.locator(".treeGrip").boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + 20, grip.y - 50, { steps: 5 });
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await waitForPaint();
  assert.equal(await editor.count(), 0);
  assert.deepEqual(
    JSON.parse((await read()).data).projects[0].rootTasks,
    stored,
  );
  // A remote change must update the label and tooltip even when all of
  // its neighbours have identical dates and need no visual update.
  const current = await read();
  const next = JSON.parse(current.data);
  Object.assign(next.projects[0].rootTasks.at(-1), {
    name: "末行更新",
    start: "2027-01-08",
    description: "同步说明",
  });
  const updated = await handle(
    db,
    owner,
    {
      op: "save",
      group: "demo",
      revision: current.revision,
      action: "远端调整末行",
      data: next,
      featureTree: true,
      planning: true,
      resources: true,
      dependencyTree: true,
      dualDelivery: true,
      phaseDependencies: true,
      phaseDeadlines: true,
    },
    "",
  );
  assert.equal(updated.status, 200);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const toast = page.locator(".toast").filter({ hasText: "远端调整末行" });
  await toast.waitFor();
  const label = last.locator(".planLabel");
  assert.match(
    await label.getAttribute("title"),
    /末行更新.*2027-01-08.*同步说明/,
  );
  assert.equal(
    await label.locator("time").getAttribute("datetime"),
    "2027-01-08",
  );
  assert.equal(await label.locator(".descIcon").count(), 1);
  assert.equal(await toast.locator("button").count(), 0);
  await page.clock.fastForward(4900);
  await toast.waitFor({ state: "hidden" });
  await page.setViewportSize(portrait);
  await waitForPaint();
  assert.equal(
    await page
      .locator('[data-rel-row="leaf0"]')
      .evaluate((e) => getComputedStyle(e).contentVisibility),
    "visible",
  );
  assert.deepEqual(errors, []);
  console.log("2500 项时间轴末行焦点、依赖线、视图切换锚点和拖动保存通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
