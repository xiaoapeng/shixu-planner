import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:"),
  server = makeServer(db);
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const p = await browser.newPage({
    viewport: { width: 360, height: 820 },
    isMobile: true,
    hasTouch: true,
  });
  p.setDefaultTimeout(4000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  // Some touch browsers continue the touch stream but do not deliver
  // pointer moves after the long press. Keep real touch events in this test.
  await p.addInitScript(() => {
    for (const type of ["pointermove", "pointerup"])
      window.addEventListener(
        type,
        (e) => {
          if (window.onlyTouch && e.pointerType === "touch")
            e.stopImmediatePropagation();
        },
        true,
      );
  });
  await signIn(p, server);
  await p.goto(origin);
  await p.locator(".timeRuler").waitFor();
  const data = JSON.parse(
    (await db.one("select data from teams where id='demo'")).data,
  );
  const project = data.projects[0],
    parent = project.features[0];
  Object.assign(parent, {
    tasks: [
      { id: "mobile", name: "RTOS", start: "", owner: "", rate: 1, days: 1.5 },
    ],
  });
  Object.assign(project, {
    from: "2026-11-01",
    to: "2027-07-09",
    features: [parent],
    phases: [],
    marks: [],
  });
  data.projects = [project];
  const reply = await p.evaluate(
    async (body) => {
      const r = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json", "x-shixu": "1" },
        body: JSON.stringify(body),
      });
      return r.ok ? "ok" : await r.text();
    },
    {
      op: "save",
      data,
      revision: (await db.one("select revision from teams where id='demo'"))
        .revision,
      group: "demo",
      planning: true,
      featureTree: true,
      phaseDependencies: true,
      resources: true,
    },
  );
  assert.equal(reply, "ok");
  await p.reload();
  const read = async () => {
    const { data, revision } = await db.one(
      "select data,revision from teams where id='demo'",
    );
    return {
      revision,
      task: JSON.parse(data).projects[0].features[0].tasks[0],
    };
  };
  const row = p.locator('[data-rel-row="mobile"]');
  const label = row.locator(".childName");
  const unscheduled = row.locator(".unscheduled");
  const bar = row.locator(".bar");
  const tip = p.locator(".dragTip");
  const session = await p.context().newCDPSession(p);
  const touch = (type, x, y) =>
    session.send("Input.dispatchTouchEvent", {
      type: "touch" + type,
      touchPoints: x == null ? [] : [{ x, y, id: 1 }],
    });
  const pause = (ms = 85) => p.waitForTimeout(ms);
  const hold = async (el) => {
    const r = await el.boundingBox();
    const x = Math.round(r.x + r.width / 2),
      y = Math.round(r.y + r.height / 2);
    await touch("Start", x, y);
    await tip.waitFor({ timeout: 1800 });
    return async (dx, dy = 0) => {
      await touch("Move", x + dx, y + dy);
      await pause();
    };
  };
  const snapshot = async (name) => {
    if (process.env.SHIXU_STAGE === "nativehold")
      await p.screenshot({ path: "work/nativehold-release/" + name + ".png" });
  };
  await unscheduled.waitFor();
  await pause(200);
  const before = await read();
  await p.evaluate(() => {
    window.onlyTouch = true;
  });
  const fallback = await hold(unscheduled);
  await snapshot("held");
  await fallback(28);
  assert.ok(await bar.isVisible(), "只有 touchmove 时也应更新排期预览");
  const fallbackStart = await bar.boundingBox();
  await fallback(72);
  assert.ok(
    (await bar.boundingBox()).x > fallbackStart.x,
    "预览替换占位条后原触点仍需生效",
  );
  await fallback(-32);
  assert.ok((await bar.boundingBox()).x < fallbackStart.x);
  await touch("Cancel");
  await unscheduled.waitFor();
  assert.deepEqual(await read(), before);
  const place = await hold(unscheduled);
  await place(62);
  await touch("End");
  await pause(340);
  assert.equal((await read()).task.start, "2026-11-05");
  assert.equal((await read()).revision, before.revision + 1);
  await p.evaluate(() => {
    window.onlyTouch = false;
  });
  await p.getByRole("button", { name: "撤销", exact: true }).tap();
  await unscheduled.waitFor();
  const baseline = await read();
  await unscheduled.focus();
  const move = await hold(unscheduled);
  await move(18);
  await snapshot("first");
  const left = await bar.boundingBox();
  await move(64);
  await snapshot("second");
  const right = await bar.boundingBox();

  assert.ok(right.x > left.x, "首次排期预览应跟手移动");
  await move(-78);
  assert.ok(await bar.isVisible(), "从排期按钮向左越过分栏仍保留第一列预览");
  await move(25);
  assert.ok((await bar.boundingBox()).x < right.x);
  await touch("End");
  await pause(340);

  assert.equal((await read()).revision, baseline.revision + 1);
  await p.getByRole("button", { name: "撤销", exact: true }).tap();
  await unscheduled.waitFor();
  const restored = await read();
  assert.equal(restored.task.start, "");
  await hold(label);
  await touch("End");
  await tip.waitFor({ state: "hidden" });
  assert.deepEqual(await read(), restored);
  const cancel = await hold(label);
  await cancel(34);
  await cancel(35, 72);
  await touch("End");
  await unscheduled.waitFor();
  assert.deepEqual(await read(), restored);
  const selectDate = row.getByRole("button", { name: "点选日期 · RTOS" });
  await selectDate.tap();
  const picker = p.getByRole("dialog", { name: "点选排期 · RTOS" });
  await picker.getByLabel("开始日期").fill("2026-11-03");
  assert.match(await picker.innerText(), /2026-11-04/);
  await snapshot("picker");
  await picker.getByRole("button", { name: "取消", exact: true }).tap();
  assert.deepEqual(await read(), restored);
  await selectDate.tap();
  const entry = await read();
  await picker.getByLabel("开始日期").fill("2026-11-03");
  await picker.getByRole("button", { name: "确认排期", exact: true }).tap();
  await pause(340);
  assert.equal((await read()).task.start, "2026-11-03");
  assert.equal((await read()).revision, entry.revision + 1);
  await p.getByRole("button", { name: "撤销", exact: true }).tap();
  await unscheduled.waitFor();
  const beforeTitle = await read();
  assert.deepEqual(beforeTitle.task, restored.task);
  const blurGesture = await hold(unscheduled);
  await blurGesture(40);
  await p.evaluate(() => window.dispatchEvent(new Event("blur")));
  await touch("End");
  await unscheduled.waitFor();
  assert.deepEqual(await read(), beforeTitle);
  // Closing a dialog restores focus to a button that the preview hides.
  // Its blur event must not cancel the gesture.
  await unscheduled.focus();
  const shift = await hold(label);
  await shift(34);
  await snapshot("label");
  assert.ok(await bar.isVisible(), "从名称拖动时应立即显示预览");
  await touch("End");
  await pause(350);
  const placed = await read();
  assert.equal(placed.task.start, "2026-11-05");
  assert.equal(placed.task.days, 1.5);
  assert.equal(placed.task.owner, "");
  assert.equal(placed.revision, beforeTitle.revision + 1);
  const moveBack = await hold(label);
  await moveBack(-38);
  await snapshot("earlier");
  assert.match(await tip.innerText(), /11\/4/);
  await touch("End");
  await pause(340);
  const moved = await read();
  assert.equal(moved.task.start, "2026-11-04");
  assert.equal(moved.revision, placed.revision + 1);
  const adjust = await hold(bar);
  await adjust(-40);
  await touch("End");
  await pause(340);
  assert.equal((await read()).task.start, "2026-11-03");
  assert.equal(await p.locator("dialog[open]").count(), 0);
  console.log("手机未指派特性从占位条和名称首次排期、双向改期、取消与撤销通过");
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
