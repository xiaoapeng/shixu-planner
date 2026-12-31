import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
import { signIn } from "../session-client.mjs";

const engine = process.env.WB_ENGINE || "chromium";
const { [engine]: browserType } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
const now = new Date("2027-01-14T12:00:00+08:00");
const realNow = Date.now;
let browser;
try {
  Date.now = () => now.getTime();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await browserType.launch({
    executablePath: engine === "chromium" ? process.env.CHROME_PATH : undefined,
  });
  const page = await browser.newPage({ hasTouch: true });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(now);
  await signIn(page, server);
  const api = async (op, params = {}) => {
    const res = await page.request.post(origin + "/api/plan", {
      headers: { origin, "x-shixu": "1" },
      data: { op, group: "demo", ...params },
    });
    assert.equal(res.status(), 200, await res.text());
    return res.json();
  };
  const task = (id, name, owner, start, pred) => ({
    id,
    name,
    owner,
    start,
    days: 1,
    rate: 1,
    predecessors: pred ? [{ id: pred, lag: 0 }] : [],
  });
  const data = sample();
  const project = data.projects[0];
  data.projects = [project];
  data.calendar = {};
  Object.assign(project, {
    id: "wire",
    from: "2027-01-01",
    to: "2027-01-31",
    phases: [],
    marks: [],
    features: [],
    rootTasks: [
      task("a", "方案", "p0", "2027-01-18"),
      task("b", "开发", "p2", ""),
      task("c", "联调 → 交接", "p2", "", "a"),
      task("d", "验收", "p0", "2027-01-21", "c"),
    ],
    studio: { order: [..."abcd"], batches: [["b", "c"]], fixed: [] },
  });
  await api("save", {
    data,
    revision: (await api("read")).revision,
    action: "试排依赖样例",
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  });
  const before = await api("read");
  await page.goto(origin + "/?group=demo&project=" + project.id);
  const studio = page.getByRole("dialog", { name: "沉浸排期", exact: true });
  const button = (name) => studio.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: "沉浸排期", exact: true }).click();
  await button("折叠A批").click();
  await studio.locator('[data-studio-task="b"] .studioName').click();
  await studio.getByLabel("只看相关连线").check();
  await button("全局").click();
  const details = studio.locator(".studioPair");
  const title = studio.locator(".studioPanel .panelTitle strong");
  const start = studio.getByLabel("批次起点");
  // An empty request has no preview. Both dependencies involving the
  // undated task need review, including the one pointing at it.
  await start.clear();
  await button("依赖 2").click();
  assert.equal(await title.innerText(), "前置依赖");
  assert.equal(await details.filter({ hasText: "需核对日期" }).count(), 2);
  await button("关闭操作面板").click();
  const state = () =>
    studio.evaluate((root) => ({
      risks: root.querySelector(".studioStatus button")?.innerText.trim() ?? "",
      ghost: root.querySelectorAll(".studioBar.ghost").length,
      paths: [...root.querySelectorAll("[data-studio-edge] .hit")].map((el) =>
        el.getAttribute("d"),
      ),
    }));
  // With a January 19 start the two pending tasks finish on January 20.
  // Moving that preview to January 21 puts only the outgoing edge at risk.
  for (const late of [false, true]) {
    await start.fill(late ? "2027-01-21" : "2027-01-19");
    const initial = await state();
    assert.equal(initial.risks, late ? "1 项需核对" : "");
    assert.equal(initial.ghost, 1);
    assert.equal(initial.paths.length, 2);
    const titles = await studio.locator("path.hit title").allTextContents();
    assert.ok(titles.includes("方案 → 「联调 → 交接」"));
    assert.ok(titles.includes("「联调 → 交接」 → 验收"));
    const link = late ? "验收" : "方案";
    const point = await studio
      .locator("path.hit")
      .filter({ hasText: link })
      .evaluate((line) => {
        const p = line
          .getPointAtLength(line.getTotalLength() / 2)
          .matrixTransform(line.getScreenCTM());
        return [Math.round(p.x), Math.round(p.y)];
      });
    if (late) await page.touchscreen.tap(...point);
    else await page.mouse.click(...point);
    const pair = await details.filter({ hasText: link }).innerText();
    assert.equal(pair.includes("需核对日期"), late, pair);
    assert.match(await title.innerText(), /尚未确认落位/);
    assert.deepEqual(await state(), initial);
    await page.keyboard.press("Escape");
    await details.waitFor({ state: "hidden" });
    assert.deepEqual(await state(), initial);
    await button("依赖 2").click();
    assert.equal(await details.count(), 2);
    assert.equal(
      await details.filter({ hasText: "需核对日期" }).count(),
      Number(late),
    );
    await button("关闭操作面板").click();
    assert.ok(await button("预览更改").isDisabled());
  }
  assert.equal((await api("read")).revision, before.revision);
  // Removing a link edits the draft, without implicitly placing either task.
  await button("依赖 2").click();
  const relation = details.filter({ hasText: "验收" });
  const source = "「" + project.name + " / 联调 → 交接」";
  assert.equal(
    await relation.locator("b").innerText(),
    source + " → " + project.name + " / 验收",
  );
  const unlink = relation.getByRole("button", {
    name: "解除依赖",
    exact: true,
  });
  assert.equal(
    await unlink.getAttribute("aria-description"),
    `第 2 条依赖，前置任务 ${source}，后续任务 ${project.name} / 验收，完成后开始 · 需核对日期`,
  );
  await unlink.press("Enter");
  assert.match(
    await studio.locator(".studioStatus").innerText(),
    /已解除依赖 「联调 → 交接」 → 验收，可撤销/,
  );
  await button("预览更改").click();
  const preview = await studio.locator(".studioDiff").innerText();
  assert.ok(preview.includes("前置 · " + source));
  await button("确认保存").click();
  await studio.waitFor({ state: "hidden" });
  const saved = await api("read");
  assert.equal(saved.revision, before.revision + 1);
  assert.deepEqual(
    saved.data.projects[0].studio,
    before.data.projects[0].studio,
  );
  const [a, b, c, d] = saved.data.projects[0].rootTasks;
  assert.deepEqual([a, b, c], before.data.projects[0].rootTasks.slice(0, 3));
  assert.equal(d.start, "2027-01-21");
  assert.equal(d.predecessors?.length ?? 0, 0);
  console.log("试排依赖、风险数量及连线一致，解除依赖不会确认待排日期");
} finally {
  Date.now = realNow;
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
