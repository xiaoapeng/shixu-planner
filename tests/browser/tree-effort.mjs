import assert from "node:assert/strict";
import { once } from "node:events";
import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";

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
  const page = await browser.newPage({
    viewport: { width: 1440, height: 920 },
  });
  page.setDefaultTimeout(5000);
  await signIn(page, server);
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.data?.projects) {
      const p = json.data.projects[0];
      const root = { owner: "", start: "", days: 0, rate: 1 };
      p.rootTasks = [
        { ...root, id: "tiny", name: "微量投入", days: 0.01 },
        { ...root, id: "whole", name: "完整人月", days: 21.75 },
        { ...root, id: "event", name: "发布", mode: "event" },
        {
          ...root,
          id: "wait",
          name: "验收",
          mode: "wait",
          waitDays: 2,
          waitUnit: "work",
        },
        { ...root, id: "unknown", name: "新方案", mode: "unknown" },
      ];
    }
    await route.fulfill({ response, json });
  });
  await page.goto(
    "http://127.0.0.1:" +
      server.address().port +
      "/?group=demo&project=alpha&view=tree",
  );
  const row = (id) => page.locator('[data-tree-id="' + id + '"]');
  const footer = page.locator(".sheet footer");
  const toggle = footer.locator('button[title^="切换人日与人月"]');
  const both = async (item, months, days) => {
    const text = await item.innerText();
    assert.ok(text.includes(months + " 人月"), text);
    assert.ok(text.includes(days + " 人日"), text);
  };
  for (const width of [1440, 740, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => document.fonts.ready);
    await both(row("a"), "0.782", "17");
    await both(row("at0"), "0.184", "4");
    await both(row("tiny"), "<0.001", "0.01");
    await both(row("whole"), "1", "21.75");
    await both(footer, "3.713", "80.76");
    for (const id of ["event", "wait", "unknown"]) {
      const detail = await row(id).locator(".treeDetail").innerText();
      assert.doesNotMatch(detail, /人月|人日/);
      assert.match(detail, /事件|等待|待估算/);
    }
    assert.equal(await toggle.count(), 0);
    if (width <= 680)
      assert.ok(
        await page
          .locator(".tree")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
    else {
      const left = async (id) =>
        (await row(id).locator(".treeEffort").boundingBox()).x;
      assert.ok(Math.abs((await left("a")) - (await left("at0"))) < 1);
    }
    if (process.env.TREE_SCREENSHOTS)
      await page.screenshot({ path: "work/treeeffort-" + width + ".png" });
  }
  await page.getByRole("button", { name: "时间轴", exact: true }).click();
  await toggle.click();
  assert.match(await footer.innerText(), /3\.713 人月/);
  await page.getByRole("button", { name: "特性树", exact: true }).click();
  await both(row("at0"), "0.184", "4");
  console.log(
    "树视图汇总、叶子、根任务和合计同时显示人月及人日，保留时间轴单位选择",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
