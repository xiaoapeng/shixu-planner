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
    viewport: { width: 1440, height: 900 },
    hasTouch: true,
  });
  page.setDefaultTimeout(4000);
  await signIn(page, server);
  const title = "多端统一身份认证及登录状态同步与权限管理";
  let nested = false;
  await page.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.data?.projects) {
      json.data.projects[0].features[0].name = title;
      if (nested) json.data.projects[0].features[1].parentId = "a";
      json.data.projects[0].name =
        "跨项目交付测试多语言混排ReleaseV1.0ReleaseV1.0ReleaseV1.0";
    }
    await route.fulfill({ response, json });
  });
  await page.goto(
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha",
  );
  const parent = page.locator('[data-rel-row="a"]');
  const task = page.locator('[data-rel-row="at0"]');
  const name = parent.locator(".featureName");
  const grip = page.getByRole("separator", { name: /宽度/ });
  const side = page.locator(".datesRow .side");
  const width = async () => (await side.boundingBox()).width;
  const aligned = async () => {
    const axis = await page.locator(".timeRuler").boundingBox();
    for (const lane of await page.locator(".child .lane").all()) {
      const rect = await lane.boundingBox();
      assert.ok(
        Math.abs(rect.x - axis.x) < 1 && Math.abs(rect.width - axis.width) < 1,
      );
    }
  };
  const readable = async () => {
    const label = name.locator("strong");
    assert.equal(await label.innerText(), title);
    assert.ok(
      await label.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.scrollHeight <= el.clientHeight + 1,
      ),
      "长标题应完整换行",
    );
  };
  await task.waitFor();
  const sameLine = async () => {
    const centers = await page
      .locator(".projectName,.subnav button,.projectHeading .projectAction")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const r = node.getBoundingClientRect();
          return r.y + r.height / 2;
        }),
      );
    assert.ok(
      Math.max(...centers) - Math.min(...centers) < 2,
      "项目名称、页签与操作同一行",
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  };
  await sameLine();
  assert.ok(
    Math.abs((await parent.boundingBox()).y - (await task.boundingBox()).y) < 1,
    "展开后汇总与首个执行项并排",
  );
  await readable();
  await aligned();
  const ticks = page.locator(".timeTicks > span");
  const sheet = page.locator(".sheet .scroll");
  const visibleTasks = () =>
    sheet.evaluate((el) => {
      const top = Math.max(
        ...[".matrixHead", ".datesRow"].map(
          (selector) =>
            el.querySelector(selector).getBoundingClientRect().bottom,
        ),
      );
      const bottom = el.getBoundingClientRect().bottom;
      return [...el.querySelectorAll(".child[data-rel-row]")]
        .filter((row) => {
          const rect = row.getBoundingClientRect();
          return rect.bottom <= bottom && rect.top >= top;
        })
        .map((row) => row.dataset.relRow);
    });
  const expanded = await visibleTasks();
  assert.ok(expanded.length >= 10);
  const initial = await width();
  assert.ok(initial <= 330, "半透明名称栏为日期留出更多空间");
  const gaps = page.getByRole("button", { name: "折叠空档" });
  assert.equal(
    await page.locator(".toolbar .compactButton + .gapSwitch").count(),
    1,
  );
  assert.ok((await gaps.boundingBox()).width <= 36);
  assert.match(await gaps.getAttribute("title"), /折叠空档/);
  await page.getByLabel("定位日期").fill("2027-01-06");
  const history = task.locator(".pastRange");
  await history.waitFor({ state: "attached" });
  const range = await history.boundingBox();
  const axis = await page.locator(".timeRuler").boundingBox();
  const tick = await ticks.first().boundingBox();
  assert.ok(Math.abs(range.x + range.width - axis.x) < 1);
  assert.ok(Math.abs(range.width - 2 * tick.width) < 1);
  assert.equal(
    await history.evaluate((el) => getComputedStyle(el).pointerEvents),
    "none",
  );
  await aligned();
  await page.getByLabel("定位日期").fill("2027-01-04");
  await history.waitFor({ state: "detached" });
  const b = await grip.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 100, b.y + b.height / 2, {
    steps: 6,
  });
  await page.mouse.up();
  assert.equal(await width(), initial + 100);
  await aligned();
  await page.reload();
  await task.waitFor();
  assert.equal(await width(), initial + 100);
  await grip.press("ArrowLeft");
  assert.ok((await width()) < initial + 100);
  await grip.dblclick();
  assert.equal(await width(), initial);
  await name.click();
  assert.equal(await task.count(), 0);
  await parent.locator(".bracket").waitFor();
  await readable();
  await name.click();
  await task.waitFor();
  for (const width of [1280, 1024, 921]) {
    await page.setViewportSize({ width, height: 800 });
    await sameLine();
    if (width >= 1024) {
      const tools = await page.locator(".sheet .toolbar").boundingBox();
      assert.ok(tools.height < 60, "小屏电脑工具栏应保持单行");
    }
    await page.getByRole("button", { name: "特性树", exact: true }).click();
    await sameLine();
    await page.getByRole("button", { name: "时间轴", exact: true }).click();
  }
  for (const width of [681, 768, 800, 819, 840, 899, 920]) {
    await page.setViewportSize({ width, height: 568 });
    for (const [action, title] of [
      ["排期工具", "排期工具"],
      ["项目设置", "编辑项目"],
      ["新建特性", "新建执行项"],
    ]) {
      const button = page.getByRole("button", { name: action, exact: true });
      assert.ok(
        await button.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const tab = document.querySelector(".projectBar .subnav");
          return (
            r.bottom <= tab.getBoundingClientRect().top &&
            el.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            )
          );
        }),
        `BB04 ${width}×568 ${action} 不应被页签遮挡`,
      );
      for (const input of ["click", "tap"]) {
        await button[input]();
        const dialog = page.getByRole("dialog", { name: title, exact: true });
        await dialog.waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      }
    }
  }
  console.log("BB04 矮窗口长项目名下三个操作均可点击、触摸");
  await page.setViewportSize({ width: 320, height: 720 });
  await page.locator(".matrix:not([data-columns])").waitFor();
  const gripRect = await grip.boundingBox();
  const firstTick = await ticks.first().boundingBox();
  assert.ok(
    gripRect.x + gripRect.width <= firstTick.x,
    "分栏手柄不能挡住第一天",
  );
  await page.getByLabel("定位日期").fill("2027-01-28");
  await page.locator(".timeBands > span").nth(1).waitFor();
  await aligned();
  await page.locator(".phaseRow").waitFor();
  const session = await page.context().newCDPSession(page);
  const touchGrip = async (finish) => {
    const handle = await grip.boundingBox();
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    for (const [type, touchPoints] of [
      ["touchStart", [{ x, y }]],
      ["touchMove", [{ x: x + 21, y }]],
      [finish, []],
    ]) {
      await session.send("Input.dispatchTouchEvent", { type, touchPoints });
    }
  };
  const mobileWidth = await width();
  await touchGrip("touchCancel");
  assert.equal(await width(), mobileWidth);
  await touchGrip("touchEnd");
  assert.ok((await width()) > mobileWidth);
  await aligned();
  await grip.press("End");
  assert.ok((await page.locator(".timeRuler").boundingBox()).width >= 140);
  await readable();
  await aligned();
  await grip.press("Enter");
  assert.equal(await width(), mobileWidth);
  assert.equal(await page.locator("dialog[open]").count(), 0);
  nested = true;
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.reload();
  await page.locator(".matrix[data-columns]").waitFor();
  const subgroup = page.locator('[data-rel-row="b"]');
  await subgroup.waitFor();
  const search = async (value) => {
    await page.getByRole("button", { name: "筛选", exact: true }).click();
    await page.getByPlaceholder("名称、描述或成员").fill(value);
    await page.getByRole("button", { name: "完成筛选", exact: true }).click();
  };
  await search("账号体系设计");
  await task.waitFor();
  assert.equal(await subgroup.count(), 0);
  assert.ok(
    Math.abs((await parent.boundingBox()).y - (await task.boundingBox()).y) < 1,
    "筛选隐藏子分组后 L2 应与首项并排",
  );
  await search("");
  await subgroup.waitFor();
  assert.ok(
    (await subgroup.boundingBox()).y > (await task.boundingBox()).y,
    "恢复筛选后保留原来的树顺序",
  );
  console.log(
    "桌面项目标题与页签同排、汇总合并、长标题、拖宽、复位、跨月对齐通过",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
