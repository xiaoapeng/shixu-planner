import assert from "node:assert/strict";
import { once } from "node:events";
import { mock } from "node:test";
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
const stamp = Date.parse("2027-01-14T23:59:50+08:00");
let browser;
mock.timers.enable({ apis: ["Date"], now: stamp });
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await browserType.launch({
    executablePath: engine === "chromium" ? process.env.CHROME_PATH : undefined,
  });
  // Viewing another row can still close the studio. Entering or clearing
  // a requested start must survive acknowledgement of the previous placement.
  for (const [original, request] of [
    ["", undefined],
    ["", "2027-02-16"],
    ["", ""],
    ["2027-01-21", "2027-02-16"],
    ["2027-01-21", ""],
  ]) {
    mock.timers.setTime(stamp);
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date(stamp));
    await signIn(page, server);
    const api = async (op, params = {}) => {
      const response = await page.request.post(origin + "/api/plan", {
        headers: { origin, "x-shixu": "1" },
        data: { op, group: "demo", ...params },
      });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    const data = sample();
    data.calendar = {};
    data.projects = data.projects.slice(0, 1);
    const project = data.projects[0];
    Object.assign(project, {
      id: "late",
      from: "2027-01-01",
      to: "2027-03-31",
      features: [],
      phases: [],
      marks: [],
      rootTasks: ["a", "b"].map((id, i) => ({
        id,
        name: id,
        owner: "p" + i,
        start: i ? original : "",
        rate: 1,
        days: 1,
      })),
      studio: { order: ["a", "b"], fixed: [], batches: [["a"], ["b"]] },
    });
    await api("save", {
      data,
      revision: (await api("read")).revision,
      action: "起点核对",
      featureTree: true,
      phaseDependencies: true,
      phaseDeadlines: true,
      studio: true,
    });
    const before = await api("read");
    await page.goto(origin + "/?group=demo&project=" + project.id);
    const dialog = page.getByRole("dialog", { name: "沉浸排期", exact: true });
    const button = (name) => dialog.getByRole("button", { name, exact: true });
    const field = dialog.getByLabel("批次起点");
    await page.getByRole("button", { name: "沉浸排期", exact: true }).click();
    let writes = 0;
    let offline = false;
    await page.route("**/api/plan", async (route) => {
      if (route.request().postDataJSON().op === "save" && ++writes === 1) {
        offline = true;
        const saved = await route.fetch();
        assert.equal(saved.status(), 200);
      }
      return offline ? route.abort("failed") : route.continue();
    });
    async function savePlacement(action = "确认落位") {
      await button(action).click();
      await button("预览更改").click();
      await button("确认保存").click();
    }
    await field.fill("2027-01-18");
    await savePlacement();
    await dialog.locator("[data-save-pending=true]").waitFor();
    await page.keyboard.press("Escape");
    await dialog.locator('[data-studio-task="b"] .studioName').click();
    if (request !== undefined) await field.fill(request);
    if (request === "") {
      mock.timers.setTime(stamp + 20000);
      await page.clock.setFixedTime(new Date(Date.now()));
    }
    offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction(
      () =>
        !document.querySelector(".planningStudio[open]") ||
        document
          .querySelector(".studioFlash")
          ?.innerText.includes("上次提交已保存"),
    );
    assert.equal(await dialog.isVisible(), request !== undefined);
    const saved = await api("read");
    assert.equal(saved.revision, before.revision + 1);
    assert.deepEqual(
      saved.data.projects[0].rootTasks.map((t) => t.start),
      ["2027-01-18", original],
    );
    if (request !== undefined) {
      await button("核对新版本").click();
      await button("重算并核对").click();
      assert.equal(await field.inputValue(), request);
      assert.ok(await button("预览更改").isDisabled());
      const action = original ? "整体平移" : "确认落位";
      assert.equal(await button(action).isEnabled(), !!request);
      if (request) {
        await savePlacement(action);
        await dialog.waitFor({ state: "hidden" });
        const final = await api("read");
        assert.equal(final.revision, saved.revision + 1);
        assert.deepEqual(
          final.data.projects[0].rootTasks.map((t) => t.start),
          ["2027-01-18", request],
        );
      }
    }
    assert.equal(writes, request ? 2 : 1);
    await page.close();
  }
  console.log("迟到回执保留下一批的手填起点及跨日清空状态，查看不阻止关闭");
} finally {
  mock.timers.reset();
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
