import { signIn } from "../session-client.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { owner } from "../../portable/factory.mjs";
import { handle } from "../../src/server/service.ts";
import { today } from "../../src/runtime.ts";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
let browser;
const errors = [];
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url =
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha";
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const read = async () =>
    await (await handle(db, owner, { op: "read" }, "")).json();
  const { data, revision } = await read();
  const p = data.projects[0];
  p.features = [];
  p.rootTasks = [
    {
      id: "code",
      owner: "p2",
      name: "交付物",
      rate: 1,
      days: 3,
      start: "2024-03-04",
      delivery: {
        strategy: "parallel",
        testDays: 5,
        repair: 1,
        unit: "work",
        actual: "2024-03-05",
      },
      actual: "2024-03-12",
    },
  ];
  p.overheads = [
    {
      id: "support",
      name: "研发支持",
      owner: "p2",
      scope: "project",
      days: 1,
      mode: "fixed",
    },
  ];
  const save = await handle(
    db,
    owner,
    {
      op: "save",
      group: "demo",
      data,
      revision,
      dualDelivery: true,
      resources: true,
      planning: true,
      dependencyTree: true,
      featureTree: true,
    },
    "",
  );
  assert.equal(save.status, 200, (await save.json()).error);
  for (const width of [1280, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      isMobile: width === 320,
      hasTouch: width === 320,
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(5200);
    const button = (name, scope = page) =>
      scope.getByRole("button", { name, exact: true });
    async function checkPending(label, field) {
      const input = page.getByRole("dialog").getByLabel(field);
      if (field === "计划快照")
        await page
          .getByRole("dialog")
          .getByText(/研发预算/)
          .waitFor();
      const before = await input.inputValue();
      const started = Promise.withResolvers();
      const release = Promise.withResolvers();
      const intercept = async (route) => {
        if (route.request().postDataJSON().op !== "save")
          return route.continue();
        started.resolve();
        await release.promise;
        await route.fulfill({ status: 400, json: { error: "模拟保存被拒绝" } });
      };
      await page.route("**/api/plan", intercept);
      const submit = button(label);
      try {
        await submit.click();
        await started.promise;
        assert.ok(await input.isDisabled());
        assert.ok(await submit.isDisabled());
        await page.keyboard.press("Escape");
        assert.ok(await input.isVisible());
      } finally {
        release.resolve();
      }
      await page.locator(".saveFailure").waitFor();
      await page.unroute("**/api/plan", intercept);
      assert.equal(await input.inputValue(), before);
      assert.ok(await input.isEnabled());
      assert.ok(await submit.isEnabled());
      if (width === 320) await submit.tap();
      else await submit.click();
    }
    const fit = async () => {
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      for (const el of await page
        .locator(".rvPanel,dialog[open],.subnav")
        .all())
        assert.ok(
          await el.evaluate((a) => a.scrollWidth <= a.clientWidth + 1),
          await el.getAttribute("class"),
        );
    };
    await signIn(page, server);
    await page.goto(url);
    await button("基线").click();
    const management = page.getByRole("dialog", { name: "项目基线管理" });
    await management.waitFor();
    await fit();
    assert.equal(await management.locator('input[type="date"]').count(), 0);
    if (width === 1280) {
      await button("选择立项基线", management).click();
      const picker = page.getByRole("dialog", { name: "选择立项基线" });
      await picker.getByText(/研发预算/).waitFor();
      await fit();
      await button("取消", picker).click();
      await management.waitFor();
    } else {
      await management.getByText("交付物", { exact: true }).waitFor();
      assert.match(await management.innerText(), /开发准出/);
      assert.match(await management.innerText(), /完整交付/);
      await fit();
      await button("更新基线", management).tap();
      await checkPending("确认更新基线", "计划快照");
      await management.waitFor({ state: "hidden" });
    }
    if (width === 1280) await management.locator("header button").click();
    await button("项目复盘").click();
    await page.locator(".rvCards").waitFor();
    assert.ok(page.url().includes("view=review"));
    if (width === 1280) {
      await button("选择立项基线").click();
      await checkPending("设为立项基线", "计划快照");
      await page.getByText(/对比 V2/).waitFor();
      await button("登记项目交付").click();
      await page.locator(".reviewForm input").fill("2024-03-12");
      await checkPending("确认交付日期", "项目实际交付日");
      await button("核对交付").waitFor();
      assert.match(await page.locator(".rvCards").innerText(), /待核对/);
    } else {
      await button("立项 V2").click();
      await page.getByText(/对比 V2/).waitFor();
    }
    await fit();
    await button("按项数").click();
    await button("按计划人日").click();
    await button("按日").click();
    await page.getByText("累计", { exact: true }).click();
    await fit();
    const row = page
      .locator(".rvRow")
      .filter({ hasText: width === 1280 ? "交付物" : "研发支持" });
    const search = page.getByLabel("搜索特性或公共投入");
    await search.fill(width === 1280 ? "交\u200b付物" : "研发\u200b支持");
    assert.equal(await row.count(), 1);
    await search.clear();
    await row.locator("summary").click();
    if (width === 1280) {
      assert.match(await row.innerText(), /开发准出/);
      assert.match(await row.innerText(), /完整交付/);
      assert.match(await row.innerText(), /实际 2024-03-12/);
      assert.match(await row.innerText(), /基线 2024-03-05/);
    }
    await button("登记实际投入", row).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator(".workLedger[open]").waitFor();
    if (width === 1280)
      await dialog.locator("select").selectOption("development");
    await dialog.getByLabel("实际人日").fill("1");
    await fit();
    await button("确认实际投入").click();
    await button("更新实际投入").waitFor();
    if (width === 1280) {
      await dialog.locator("select").selectOption("repair");
      await dialog.getByLabel("实际人日").fill("0");
      await button("确认实际投入").click();
      await button("更新实际投入").waitFor();
    }
    await button("关闭", dialog).click();
    await page.reload();
    await page.locator(".rvCards").waitFor();
    await page.getByText(/对比 V/).waitFor();
    assert.equal(
      await page.locator(".projectHeading .status").textContent(),
      "已交付",
    );
    await fit();
    if (width === 320) {
      assert.match(await page.locator(".rvCards").innerText(), /待核对/);
      await button("核对实际投入").click();
      await button("确认登记完整").click();
      await page.getByText("少用 2 人日", { exact: true }).waitFor();
      const { members } = await db.one(
        "SELECT members FROM teams WHERE id='demo'",
      );
      await db.write(
        "UPDATE teams SET members=?,revision=revision+1 WHERE id='demo'",
        JSON.stringify([{ ...owner, manager: false, projects: [] }]),
      );
      await page.reload();
      await button("查看项目基线").tap();
      await management.getByText("交付物", { exact: true }).waitFor();
      assert.equal(await button("更新基线", management).count(), 0);
      await button("立项 V2", management).tap();
      await management.getByText(/按 V2/).waitFor();
      await fit();
      await management.locator("header button").tap();
      assert.equal((await read()).work.ledger, undefined);
      await db.write(
        "UPDATE teams SET members=?,revision=revision+1 WHERE id='demo'",
        members,
      );
    }
    if (process.env.REVIEW_SCREEN)
      await page.screenshot({
        path: "work/dual-release/review" + width + ".png",
        fullPage: true,
      });
    await page.close();
  }
  const result = await read();
  assert.equal(result.data.projects[0].review.original, 2);
  assert.equal(result.data.projects[0].review.actual, "2024-03-12");
  assert.equal(result.work.ledger.length, 3);
  assert.ok(result.work.ledger.some((l) => l.day === today()));
  assert.deepEqual(errors, []);
  console.log(
    "项目复盘 · 双基线、交付、缺报、零修复、公共投入、手机与电脑通过",
  );
} finally {
  await browser?.close();
  server.close();
  db.close();
}
