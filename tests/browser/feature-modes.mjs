import { signIn } from "../session-client.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";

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
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 920 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(4500);
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true });
  const dialog = page.locator("dialog[open]");
  const read = () =>
    page.evaluate(async () => {
      const r = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json", "x-shixu": "1" },
        body: JSON.stringify({ op: "read", group: "demo" }),
      });
      if (!r.ok) throw Error("read " + r.status);
      return r.json();
    });
  const save = async (action, client = page) => {
    const done = client.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await action();
    const response = await done;
    assert.equal(response.status(), 200);
    await dialog.waitFor({ state: "hidden" });
    return (await read()).data.projects[0];
  };
  const add = async (name, mode) => {
    await button("新建特性").click();
    await dialog.locator('input[maxlength="80"]').first().fill(name);
    await dialog.getByLabel("排期方式").selectOption(mode);
  };
  const start = dialog.getByLabel("开始日期");
  const submit = () => save(() => button("保存", dialog).click());
  const item = (plan, name) => plan.rootTasks.find((x) => x.name === name);
  const bar = (name) =>
    page
      .locator(".bar")
      .and(page.getByRole("button", { name: new RegExp(name) }));
  await signIn(page, server);
  await page.goto("http://127.0.0.1:" + server.address().port);
  await add("未定人选的评审", "");
  await dialog.getByLabel("负责人").selectOption({ index: 1 });
  await start.fill("2027-01-06");
  await dialog.getByLabel("工作量（人天）").fill("0.27");
  await dialog.getByLabel("2027-01-06 精确投入").fill("0.12");
  await dialog.getByLabel("负责人").selectOption("");
  assert.equal(await start.inputValue(), "2027-01-06");
  assert.equal(
    await dialog.locator(".waveDay.hot, .waveLimit, .waveExcess").count(),
    0,
  );
  await dialog.getByLabel("2027-01-06 精确投入").fill("0.13");
  await dialog.getByLabel("排期方式").selectOption("unknown");
  await dialog.getByLabel("排期方式").selectOption("");
  assert.equal(await start.inputValue(), "2027-01-06");
  assert.equal(
    await dialog.getByLabel("2027-01-06 精确投入").inputValue(),
    "0.13",
  );
  await button("人选与倒排", dialog).click();
  await dialog.getByLabel("所需角色").fill("评审");
  const work = item(await submit(), "未定人选的评审");
  assert.equal(work.role, "评审");
  assert.deepEqual(work.profile, [0.13]);
  assert.equal(work.owner, "");
  assert.equal(work.days, 0.27);
  await button("全局").click();
  const moved = await save(() => bar(work.name).press("ArrowRight"));
  assert.equal(item(moved, work.name).start, "2027-01-07");
  const dragRight = async (name) => {
    const target = bar(name);
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 65, y, { steps: 8 });
    await page.mouse.up();
  };
  const afterDrag = item(await save(() => dragRight(work.name)), work.name);
  assert.ok(afterDrag.start > "2027-01-07");
  assert.deepEqual(afterDrag.profile, work.profile);
  await add("评审确认", "event");
  await start.fill("2027-01-09");
  const event = item(await submit(), "评审确认");
  assert.equal(event.days, 0);
  assert.equal(event.start, "2027-01-09");
  assert.equal(
    item(await save(() => bar(event.name).press("ArrowRight")), event.name)
      .start,
    "2027-01-10",
  );
  assert.ok(
    item(await save(() => dragRight(event.name)), event.name).start >
      "2027-01-10",
  );
  await add("外部结果等待", "wait");
  await start.fill("2027-01-08");
  await dialog.getByLabel("等待时长").fill("3");
  await dialog.getByLabel("等待单位").selectOption("calendar");
  await dialog.getByText("2027-01-10", { exact: true }).first().waitFor();
  const wait = item(await submit(), "外部结果等待");
  assert.equal(wait.waitDays, 3);
  assert.equal(wait.waitUnit, "calendar");
  assert.ok(
    item(await save(() => dragRight(wait.name)), wait.name).start >
      "2027-01-08",
  );
  await page.evaluate(
    async ({ data, revision }) => {
      data.projects[0].overheads = [
        {
          id: "support",
          name: "现场支持",
          owner: data.people[0].id,
          scope: "phase",
          phaseId: data.projects[0].phases[0].id,
          mode: "rate",
          rate: 0.2,
        },
        {
          id: "varying",
          name: "按阶段支持",
          owner: "",
          scope: "project",
          mode: "phases",
          rates: {
            [data.projects[0].phases[1].id]: 0.1,
            [data.projects[0].phases[2].id]: 0,
          },
        },
      ];
      const r = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json", "x-shixu": "1" },
        body: JSON.stringify({
          op: "save",
          revision,
          group: "demo",
          data,
          action: "添加公共投入",
          resources: true,
          featureTree: true,
          planning: true,
          dependencyTree: true,
        }),
      });
      if (!r.ok) throw Error(await r.text());
    },
    await read(),
  );
  await page.reload();
  const header = page.locator(".overheadGroup .featureName");
  await header.waitFor();
  assert.equal(await header.getAttribute("aria-expanded"), "false");
  await header.click();
  await bar("现场支持").click();
  assert.equal(await dialog.getByLabel("事项名称").inputValue(), "现场支持");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await button("特性树").click();
  assert.equal(await page.locator(".overheadGroup, .overheadRow").count(), 0);
  await button("时间轴").click();
  const verifyDeletionBlocked = async () => {
    await button("删除", dialog).click();
    assert.match(await dialog.innerText(), /项目人力.*公共投入.*现场支持/s);
    assert.ok(await button("确认删除", dialog).isDisabled());
    await button("取消", dialog).click();
  };
  const saved = await read();
  await button("项目设置").click();
  await dialog
    .locator(".listRow")
    .filter({ hasText: saved.data.projects[0].phases[0].name })
    .first()
    .click();
  await verifyDeletionBlocked();
  await button("人力管理").click();
  await button("人力池").click();
  await button("编辑").first().click();
  await verifyDeletionBlocked();
  assert.equal((await read()).revision, saved.revision);
  await button("项目排期").click();
  const [, positive, zero] = saved.data.projects[0].phases;
  for (const phase of [positive, zero]) {
    await button("项目设置").click();
    await dialog
      .locator(".listRow")
      .filter({ hasText: phase.name })
      .first()
      .click();
    await button("删除", dialog).click();
    if (phase === positive) {
      assert.match(await dialog.innerText(), /按阶段支持/);
      assert.ok(await button("确认删除", dialog).isDisabled());
      await button("取消", dialog).click();
    } else {
      assert.ok(await button("确认删除", dialog).isEnabled());
      const changed = await save(() => button("确认删除", dialog).click());
      assert.deepEqual(changed.overheads[1].rates, { [positive.id]: 0.1 });
      assert.ok(!changed.phases.some((x) => x.id === zero.id));
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await add("待估算的需求", "unknown");
  assert.equal(await dialog.getByLabel("基线交期").count(), 0);
  assert.equal(await start.count(), 0);
  const unknown = item(await submit(), "待估算的需求");
  assert.equal(unknown.start, "");
  assert.equal(unknown.baseline, undefined);
  await page.reload();
  await button("特性树").click();
  await page
    .locator('[data-tree-id="' + unknown.id + '"]')
    .getByText("待估算", { exact: true })
    .first()
    .waitFor();
  await button("筛选").click();
  const filters = page.getByRole("dialog", { name: "筛选特性" });
  await button("待估算", filters).click();
  assert.equal(
    await button("待估算", filters).getAttribute("aria-pressed"),
    "true",
  );
  await button("完成筛选", filters).click();
  await page.locator('[data-tree-id="' + unknown.id + '"]').waitFor();
  assert.equal(await page.locator(".row.child").count(), 1);
  assert.deepEqual(errors, []);
  console.log(
    "task modes, unassigned profiles, keyboard moves and mobile tree OK",
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
