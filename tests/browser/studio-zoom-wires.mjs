import assert from "node:assert/strict";
import { once } from "node:events";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { sample } from "../../src/domain/sample.ts";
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
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  page.setDefaultTimeout(5000);
  await signIn(page, server);
  const api = async (op, body = {}) => {
    const response = await page.request.post(origin + "/api/plan", {
      headers: { origin, "x-shixu": "1" },
      data: { op, group: "demo", ...body },
    });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  const data = sample();
  const project = data.projects[0];
  data.projects = [project];
  data.calendar = {};
  const work = (id, name, owner, start, days) => ({
    id,
    name,
    owner,
    start,
    days,
    rate: 1,
  });
  Object.assign(project, {
    from: "2027-01-01",
    to: "2027-03-31",
    features: [],
    phases: [],
    marks: [],
    rootTasks: [
      work("wa", "接口开发", "p2", "2027-01-29", 0.5),
      work("wb", "页面开发", "p2", "2027-01-29", 0.5),
      {
        ...work("wc", "联调验收", "p0", "2027-02-01", 1),
        predecessors: [
          { id: "wa", lag: 0 },
          { id: "wb", lag: 0 },
        ],
      },
    ],
    studio: {
      order: ["wa", "wb", "wc"],
      fixed: [],
      batches: [["wa", "wb"], ["wc"]],
    },
  });
  const { revision } = await api("save", {
    revision: (await api("read")).revision,
    data,
    action: "折叠批次跨月依赖",
    planning: true,
    featureTree: true,
    dependencyTree: true,
    resources: true,
    dualDelivery: true,
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  });
  await page.clock.setFixedTime(new Date("2026-12-30T04:00:00Z"));
  await page.goto(origin + "/?group=demo&project=" + project.id);
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true });
  await button("排期工具").tap();
  await button("沉浸排期").tap();
  const dialog = page.getByRole("dialog", { name: "沉浸排期", exact: true });
  await button("全局", dialog).tap();
  const paths = dialog.locator("[data-studio-edge] .hit");
  const panel = dialog.locator(".studioPanel.edges");
  for (const folded of [false, true]) {
    if (folded) await button("折叠A批", dialog).tap();
    await paths.nth(1).waitFor({ state: "attached" });
    // Find an actual touch point on the SVG, including both hit areas
    // after folding. A path's bounding-box centre can miss its curve.
    const point = await paths.evaluateAll((all, folded) => {
      const path = all.find((p) =>
        p.querySelector("title").textContent.includes("接口开发"),
      );
      const matrix = path.getScreenCTM();
      const length = path.getTotalLength();
      for (let n = 1; n < 10; n++) {
        const q = path
          .getPointAtLength((length * n) / 10)
          .matrixTransform(matrix);
        const x = Math.round(q.x),
          y = Math.round(q.y);
        const hits = document
          .elementsFromPoint(x, y)
          .filter((el) => all.includes(el));
        if (hits.includes(path) && hits.length === (folded ? 2 : 1))
          return { x, y };
      }
    }, folded);
    assert.ok(
      point,
      folded ? "折叠后应有两条重叠连线" : "展开时应能单独点选接口开发",
    );
    await page.touchscreen.tap(point.x, point.y);
    await panel.waitFor();
    const pairs = await panel.locator(".studioPair b").allInnerTexts();
    assert.equal(pairs.length, folded ? 2 : 1);
    assert.ok(pairs.some((s) => /接口开发.*→.*联调验收/.test(s)));
    if (folded) {
      assert.ok(pairs.some((s) => /页面开发.*→.*联调验收/.test(s)));
      assert.match(await panel.innerText(), /2 条依赖线重叠/);
    }
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.ok(await dialog.isVisible());
  }
  assert.equal((await api("read")).revision, revision);
  console.log("全局视图可点选单条依赖，折叠批次后点按重叠处可核对两条依赖");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
