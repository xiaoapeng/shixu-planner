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
const wide = { width: 932, height: 430 };
const narrow = { width: 390, height: 844 };
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({
    viewport: narrow,
    hasTouch: true,
    isMobile: true,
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
  project.from = "2027-01-01";
  project.to = "2027-03-31";
  for (const key of ["phases", "marks"]) {
    project[key] = [project.from, "2027-01-19", "2027-02-09", "2027-03-02"].map(
      (date, i) => ({ id: key + i, name: "交接节点" + i, date, color: i % 3 }),
    );
  }
  const { revision } = await api("save", {
    revision: (await api("read")).revision,
    data,
    action: "横竖屏切换样例",
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  });
  await page.goto(origin + "/?group=demo&project=" + project.id);
  await page.getByRole("button", { name: "排期工具", exact: true }).tap();
  const entry = { name: "沉浸排期", exact: true };
  await page.getByRole("button", entry).tap();
  const dialog = page.getByRole("dialog", entry);
  await dialog.getByRole("button", { name: "全局", exact: true }).tap();
  const detail = dialog.locator(".studioScaleDetail");
  for (const row of [".studioMarks", ".studioPhases"]) {
    await page.setViewportSize(wide);
    const chosen = dialog
      .locator(row)
      .getByRole("button", { name: /交接节点1/ });
    const merged = dialog
      .locator(row)
      .getByRole("button", { name: /交接节点0.*交接节点1/s });
    await merged.waitFor({ state: "hidden" });
    await chosen.tap();
    await detail.waitFor();
    for (const size of [narrow, wide, narrow]) {
      await page.setViewportSize(size);
      await merged.waitFor({ state: size === narrow ? "visible" : "hidden" });
      assert.ok(
        await chosen.evaluate((el) => el === document.activeElement),
        row,
      );
      assert.match(await detail.innerText(), /交接节点1/);
    }
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });
    assert.ok(await dialog.isVisible());
    assert.ok(await chosen.evaluate((el) => el === document.activeElement));
  }
  assert.equal((await api("read")).revision, revision);
  console.log("阶段和里程碑合组与拆开后保留详情及焦点，Esc 仅关闭详情");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
