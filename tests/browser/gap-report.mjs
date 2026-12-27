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
assert.equal((await db.one("PRAGMA database_list")).file, "");

// Both projects have a task with the same name and the same overloaded
// owner. The first project also has two unassigned namesakes, one without
// a role and one with both spare and insufficient role capacity.
function groupingFixture(data) {
  const [first, second] = data.projects;
  const task = (id, name, days, extra) => ({
    id,
    name,
    days,
    start: "2027-01-04",
    rate: 1,
    owner: "",
    ...extra,
  });
  const phases = (prefix) =>
    ["2027-01-04", "2027-01-06"].map((date, i) => ({
      id: prefix + i,
      name: i ? "开发" : "设计",
      date,
      color: i,
    }));
  first.phases = phases("main");
  second.phases = phases("other");
  data.people.find((p) => p.id === "p1").name = data.people.find(
    (p) => p.id === "p0",
  ).name;
  first.features = [
    { id: "parent", name: "平台", color: 0, tasks: [] },
    {
      id: "branch",
      parentId: "parent",
      name: "待协调分支",
      color: 0,
      tasks: [
        task("candidate", "待指派特性", 2.5, {
          role: "后端工程师",
          profile: [1, 0, 1, 0.5],
        }),
      ],
    },
    {
      id: "otherBranch",
      name: "其他工作",
      color: 1,
      tasks: [
        task("unknownRole", "待指派特性", 1.25, { rate: 0.5 }),
        task("partial", "暂时占用", 0.5, { owner: "p2" }),
        task("busy", "并行特性", 3, { owner: "p0" }),
        task("finished", "已完成特性", 2, { actual: "2027-01-05" }),
        task("undated", "暂未排期", 5, { start: "" }),
      ],
    },
  ];
  second.features = [
    {
      id: "remote",
      name: "跨项目",
      color: 2,
      tasks: [task("busyOther", "并行特性", 3, { owner: "p0" })],
    },
  ];
  return { ...data, projects: [first, second], calendar: {} };
}
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  const p = await browser.newPage({
    viewport: { width: 1370, height: 910 },
    hasTouch: true,
  });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(5000);
  await signIn(p, server);
  const btn = (name) => p.getByRole("button", { name, exact: true });
  const gap = p.locator(".gapReport");
  const metrics = gap.locator(".gapMetrics");
  const checkFit = async () =>
    assert.ok(
      await gap.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().right <= window.innerWidth + 1,
      ),
    );
  const snap = async (id) => {
    if (process.env.SHIXU_STAGE === "teamadmin")
      await p.screenshot({ path: "work/teamadmin-release/gap-" + id + ".png" });
  };
  await p.goto(origin + "/?group=demo&project=alpha&view=effort");
  await btn("人力缺口").waitFor();
  assert.equal(
    await btn("角色缺口").count(),
    0,
    "岗位明细应在统一的人力缺口页",
  );
  await btn("人力缺口").click();
  assert.match(await metrics.innerText(), /4.49 人日/);
  assert.equal(await gap.getByLabel("筛选项目").count(), 0);
  await gap.getByLabel("筛选风险").selectOption("noCommitment");
  await btn("查看明细 · 智能座舱 2.0 / 需求分析").click();
  assert.match(await gap.locator(".gapDetails").innerText(), /账号体系设计/);
  await checkFit();
  await snap("project");
  await btn("人力管理").click();
  await btn("人力缺口").click();
  assert.match(await metrics.innerText(), /6.5 人日[\s\S]*0.299 人月/);
  assert.match(
    await gap.locator(".gapPeak").innerText(),
    /智能座舱.*设计开发.*3.49/,
  );
  await checkFit();
  await snap("group");
  await gap.getByRole("button", { name: /已排期但未确认交期/ }).click();
  assert.equal(await gap.getByLabel("筛选风险").inputValue(), "noCommitment");
  const counts = await gap.locator(".gapRowAmount b").allTextContents();
  assert.match(counts[0], /项$/);
  assert.deepEqual(
    counts,
    [...counts].sort((a, b) => parseInt(b) - parseInt(a)),
  );
  await gap.getByLabel("筛选风险").selectOption("conflict");
  await gap.locator(".gapStageButton").first().click();
  assert.match(await gap.locator(".gapDetails").innerText(), /需协调/);
  await gap.getByLabel("筛选项目").selectOption("beta");
  assert.match(await metrics.innerText(), /1.76 人日/);
  assert.equal(await gap.locator(".gapStageRow").count(), 2);
  await p
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await btn("复制汇报摘要").click();
  await gap.getByText("已复制", { exact: true }).waitFor();
  const copy = await p.evaluate(() => navigator.clipboard.readText());
  assert.match(copy, /车联服务平台[\s\S]*1.76 人日[\s\S]*联调测试/);
  assert.match(copy, /优先协调人员/);
  assert.match(copy, /待确认交期举例/);
  await p.setViewportSize({ width: 320, height: 730 });
  await gap.getByLabel("筛选项目").selectOption("");
  await gap.locator(".gapStageButton").first().tap();
  await gap.locator(".gapDetails").waitFor();
  await checkFit();
  await snap("narrow");
  await gap.getByLabel("筛选风险").selectOption("undated");
  await gap.locator(".gapStageButton").first().tap();
  assert.match(await gap.locator(".gapDetails").innerText(), /未排期/);
  await gap.getByLabel("筛选风险").selectOption("unknown");
  assert.equal(await gap.locator(".gapStageRow").count(), 0);
  await checkFit();

  await p.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.data?.projects) json.data = groupingFixture(json.data);
    await route.fulfill({ response, json });
  });
  await p.goto(origin + "/?group=demo&project=alpha&view=effort");
  await btn("人力缺口").tap();
  const focus = gap.locator(".gapFocus");
  const cards = focus.locator(".gapCard[data-task-id]");
  const card = (id) => focus.locator('.gapCard[data-task-id="' + id + '"]');
  const assertCards = async (...ids) => {
    assert.deepEqual(
      (
        await cards.evaluateAll((nodes) => nodes.map((el) => el.dataset.taskId))
      ).sort(),
      ids.sort(),
    );
    await checkFit();
  };
  const unassigned = btn("查看未指派");
  const conflict = btn("查看超载");
  assert.match(await metrics.innerText(), /5\.25 人日/);
  assert.match(await unassigned.innerText(), /3\.75 人日/);
  assert.match(await conflict.innerText(), /1\.5 人日/);
  await assertCards("candidate", "unknownRole");
  await unassigned.tap();
  await assertCards("candidate", "unknownRole");
  const assertRange = async (id, end) => {
    const range = card(id).getByText("2027-01-04 至 " + end, { exact: true });
    await range.waitFor();
    assert.equal(
      await range.evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        return text.getClientRects().length;
      }),
      1,
      "320 像素宽度下日期范围应完整显示在一行",
    );
  };
  for (const id of ["candidate", "unknownRole"]) {
    assert.ok(
      (
        await card(id).locator(".gapCardLink").getAttribute("aria-label")
      ).includes("编号 " + id),
    );
    assert.ok(
      (await card(id).locator(".gapCardInfo small").innerText()).endsWith(
        "编号 " + id,
      ),
    );
  }
  await assertRange("candidate", "2027-01-07");
  await assertRange("unknownRole", "2027-01-06");
  // Jan 4 is partially covered by another engineer's spare capacity;
  // Jan 5 is a deliberate pause. Each real day should appear exactly once.
  const pending = card("candidate");
  assert.match(await pending.innerText(), /2\.5 人日/);
  assert.match(await card("unknownRole").innerText(), /岗位待确认/);
  const daily = pending.locator("details.gapDaily");
  assert.equal(await daily.getAttribute("open"), null);
  assert.equal(await daily.locator(".gapDayRow").count(), 0);
  await daily.locator("summary").tap();
  const dailyDates = async (details) => {
    const dates = details.locator(".gapDayRow b");
    await dates.first().waitFor();
    return dates.allTextContents();
  };
  assert.deepEqual(await dailyDates(daily), [
    "2027-01-04",
    "2027-01-06",
    "2027-01-07",
  ]);
  assert.match(
    await daily.locator(".gapDayRow").first().innerText(),
    /未指派 1 人日/,
  );
  assert.ok(
    await daily.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    "手机展开三天明细时不应产生内层滚动，最后一天应完整显示",
  );
  await checkFit();
  await daily.locator("summary").tap();
  await conflict.tap();
  await assertCards("busy");
  const over = card("busy");
  assert.match(await over.innerText(), /1\.5 人日/);
  await over.locator("details.gapDaily summary").tap();
  assert.deepEqual(await dailyDates(over.locator(".gapDaily")), [
    "2027-01-04",
    "2027-01-05",
    "2027-01-06",
  ]);
  await checkFit();
  await p.getByLabel("人力统计范围").selectOption("branch");
  assert.match(await metrics.innerText(), /2\.5 人日/);
  assert.match(await conflict.innerText(), /(?:^|\s)0 人日/);
  await btn("复制汇报摘要").tap();
  await gap.getByText("已复制", { exact: true }).waitFor();
  assert.match(
    await p.evaluate(() => navigator.clipboard.readText()),
    /平台 \/ 待协调分支/,
  );
  await unassigned.tap();
  await assertCards("candidate");
  await card("candidate").locator(".gapCardLink").tap();
  const editor = p.locator("dialog[open]");
  await editor.waitFor();
  assert.equal(await editor.getByLabel("工作量（人日）").inputValue(), "2.5");
  await editor.getByRole("button", { name: "关闭", exact: true }).tap();
  await editor.waitFor({ state: "hidden" });
  assert.equal(await p.getByLabel("人力统计范围").inputValue(), "branch");
  await p.getByLabel("人力统计范围").selectOption("");
  assert.match(await metrics.innerText(), /5\.25 人日/);
  await btn("人力管理").tap();
  await btn("人力缺口").tap();
  assert.match(await metrics.innerText(), /6\.75 人日/);
  assert.match(await unassigned.innerText(), /3\.75 人日/);
  assert.match(await conflict.innerText(), /3 人日/);
  await conflict.tap();
  await assertCards("busy", "busyOther");
  assert.match(await card("busy").innerText(), /智能座舱 2.0/);
  assert.match(await card("busyOther").innerText(), /车联服务平台/);
  await assertRange("busy", "2027-01-06");
  await assertRange("busyOther", "2027-01-06");
  await gap
    .locator(".gapRoles")
    .getByRole("button", { name: "查看岗位 · 后端工程师", exact: true })
    .tap();
  await assertCards("candidate");
  const roleInfo = focus.locator(".gapRoleInfo");
  assert.match(await roleInfo.innerText(), /余量不足 0\.5 人日/);
  await roleInfo.locator("summary").tap();
  assert.match(await roleInfo.innerText(), /周宁/);
  await checkFit();
  await btn("复制汇报摘要").tap();
  await gap.getByText("已复制", { exact: true }).waitFor();
  const groupCopy = await p.evaluate(() => navigator.clipboard.readText());
  assert.match(groupCopy, /6\.75 人日/);
  assert.match(groupCopy, /3\.75 人日/);
  assert.match(groupCopy, /后端工程师/);
  assert.match(groupCopy, /优先协调人员.*p0/);
  console.log("未指派全量、逐日折叠、同名跨阶段、跨项目超载和分支筛选通过");
  assert.deepEqual(errors, []);
  console.log("项目与组缺口、交期未承诺、冲突、未排、汇报复制和窄屏通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
