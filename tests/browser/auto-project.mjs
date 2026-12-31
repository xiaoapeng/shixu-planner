import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "../../portable/sqlite.mjs";
import { makeServer } from "../../portable/server.mjs";
import { sample } from "../../src/domain/sample.ts";
import { signIn } from "../session-client.mjs";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
assert.equal((await db.one("PRAGMA database_list")).file, "");
const server = makeServer(db);
const realNow = Date.now;
const now = new Date("2026-12-27T03:00:00Z");
Date.now = () => now.getTime();
const errors = [];
const btn = (scope, name) => scope.getByRole("button", { name, exact: true });
let browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const client = async (mobile = false) => {
    const page = await browser.newPage({
      viewport: mobile
        ? { width: 320, height: 640 }
        : { width: 1280, height: 860 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.setDefaultTimeout(5500);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(now);
    await signIn(page, server);
    return page;
  };
  const p = await client();
  const call = async (op, params = {}, request = p.request) => {
    const response = await request.post(url + "/api/plan", {
      headers: { origin: url, "x-shixu": "1" },
      data: { op, group: "demo", ...params },
    });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  };
  const seed = (data, revision, request) =>
    call(
      "save",
      {
        data,
        revision,
        action: "自动排期验收",
        planning: true,
        resources: true,
        featureTree: true,
        dependencyTree: true,
        dualDelivery: true,
        phaseDependencies: true,
      },
      request,
    );
  const data = sample();
  const [project, other] = data.projects;
  const [, upstream, downstream] = project.features[3].tasks;
  upstream.predecessors = [{ id: "alphas0", lag: 0, type: "FS" }];
  downstream.predecessors = [{ id: upstream.id, lag: 0 }];
  project.rootTasks = [
    {
      id: "blocked",
      name: "等待前置项",
      owner: "",
      start: "",
      days: 1,
      rate: 1,
      predecessors: [{ id: "ct3", lag: 0 }],
    },
    {
      id: "dated",
      name: "已排日期",
      owner: "",
      start: "2027-01-08",
      days: 2,
      rate: 1,
      profile: [0.25, 0, 1, 0.75],
    },
  ];
  other.rootTasks = [
    { id: "outside", name: "其他项目", owner: "", start: "", days: 1, rate: 1 },
  ];
  await seed(data, (await call("read")).revision);
  const base = await call("read");
  const fits = async (dialog) => {
    assert.ok(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
  };
  const chooseTask = (dialog, task) =>
    dialog.getByRole("checkbox", {
      name: "选择执行项 " + task.name,
      exact: true,
    });
  const chooseMember = (dialog, member) =>
    dialog.getByRole("checkbox", {
      name: "选择成员 " + member.name,
      exact: true,
    });
  const configure = async (page, toolsOpen = false) => {
    if (!toolsOpen) await btn(page, "排期工具").click();
    if (!toolsOpen && process.env.SHIXU_STAGE === "autoproject")
      await page.screenshot({
        path: "work/autoproject-tools" + page.viewportSize().width + ".png",
      });
    await btn(page, "设置自动排期").click();
    const dialog = page.getByRole("dialog", { name: "自动排期" });
    await dialog.waitFor();
    await fits(dialog);
    assert.ok(await btn(dialog, "预览排期").isDisabled());
    assert.equal(
      await dialog.locator('input[type="checkbox"]:checked').count(),
      0,
    );
    return dialog;
  };
  const preview = async (page, toolsOpen = false) => {
    const dialog = await configure(page, toolsOpen);
    await btn(dialog, "全选执行项").click();
    await btn(dialog, "预览排期").click();
    if (process.env.SHIXU_STAGE === "autoproject")
      await page.screenshot({
        path: "work/autoproject-preview" + page.viewportSize().width + ".png",
      });
    return dialog;
  };
  await p.goto(url);
  const dialog = await configure(p);
  const row = (id) => dialog.locator('[data-auto-task="' + id + '"]');
  const dated = project.rootTasks[1];
  const datedTab = btn(dialog, "已排期未指派");
  assert.equal(await datedTab.count(), 1, "已排期未指派应可单独选择");
  assert.equal(await datedTab.getAttribute("aria-pressed"), "false");
  assert.match(await datedTab.innerText(), /已排期未指派\s*1$/);
  for (const name of ["已排日期", "其他项目", "多媒体稳定性测试"])
    assert.equal(await chooseTask(dialog, { name }).count(), 0);
  await chooseTask(dialog, downstream).check();
  await btn(dialog, "预览排期").click();
  assert.match(await row(downstream.id).innerText(), /前置/);
  assert.equal(await row(upstream.id).count(), 0);
  assert.equal(await btn(dialog, /确认排期/).count(), 0);
  await btn(dialog, "补选前置项").click();
  assert.match(await row(upstream.id).innerText(), /2027-01-11/);
  assert.match(await row(downstream.id).innerText(), /2027-01-18/);
  assert.match(await dialog.innerText(), /前置依赖.*顺序/);
  assert.equal(
    await dialog
      .locator("[data-auto-task]")
      .first()
      .getAttribute("data-auto-task"),
    upstream.id,
  );
  await btn(dialog, "调整选择").click();
  assert.ok(await chooseTask(dialog, downstream).isChecked());
  assert.ok(await chooseTask(dialog, upstream).isChecked());
  assert.ok(await btn(dialog, "上移 " + downstream.name).isDisabled());
  await btn(dialog, "清空执行项").click();
  assert.ok(await btn(dialog, "预览排期").isDisabled());
  const search = dialog.getByRole("searchbox", { name: "搜索执行项" });
  await search.fill("车辆\u200b控制");
  await btn(dialog, "全选匹配的执行项").click();
  await search.clear();
  assert.ok(await chooseTask(dialog, upstream).isChecked());
  assert.ok(await chooseTask(dialog, downstream).isChecked());
  assert.ok(!(await chooseTask(dialog, project.rootTasks[0]).isChecked()));
  await btn(dialog, "全选执行项").click();
  await datedTab.click();
  assert.ok(!(await chooseTask(dialog, dated).isChecked()));
  assert.ok(
    await dialog.getByText(/仅指派负责人.*2027-01-08.*2027-01-13/).isVisible(),
  );
  await btn(dialog, "未排期").click();
  assert.ok(await chooseTask(dialog, upstream).isChecked());
  await btn(dialog, "预览排期").click();
  const apply = btn(dialog, "确认排期 2 项");
  await apply.waitFor();
  assert.match(await row(upstream.id).innerText(), /2027-01-11/);
  assert.match(await row(downstream.id).innerText(), /2027-01-18/);
  assert.match(await row("blocked").innerText(), /前置/);
  for (const id of ["dated", "outside", "ct3"])
    assert.equal(await row(id).count(), 0);
  await btn(dialog, "只看未安排").click();
  assert.equal(await row(upstream.id).count(), 0);
  assert.equal(await apply.count(), 0);
  await btn(dialog, "核对 2 项日期").click();
  await btn(dialog, "调整选择").click();
  await dialog.getByLabel("最早开始日期").fill("2027-01-27");
  await btn(dialog, "预览排期").click();
  assert.match(await row(upstream.id).innerText(), /晚于项目结束日/);
  await btn(dialog, "调整选择").click();
  await dialog.getByLabel("最早开始日期").fill("2027-01-14");
  await btn(dialog, "预览排期").click();
  assert.match(await row(upstream.id).innerText(), /2027-01-14/);
  assert.match(await row(downstream.id).innerText(), /2027-01-21/);
  await btn(dialog, "调整选择").click();
  await btn(dialog, "返回").click();
  await preview(p, true);
  assert.equal((await call("read")).revision, base.revision);
  const changed = structuredClone(base.data);
  changed.projects[0].name += " 新版";
  await seed(changed, base.revision);
  await btn(dialog, "重新计算").waitFor();
  assert.ok(await apply.isDisabled());
  await btn(dialog, "重新计算").click();
  await apply.click();
  await dialog.waitFor({ state: "hidden" });
  const saved = await call("read");
  assert.equal(saved.revision, base.revision + 2);
  const expected = structuredClone(changed);
  expected.projects[0].features[3].tasks[1].start = "2027-01-11";
  expected.projects[0].features[3].tasks[2].start = "2027-01-18";
  assert.deepEqual(saved.data, expected);
  await preview(p);
  assert.match(await dialog.innerText(), /可排期 0 项/);
  assert.equal(await btn(dialog, /确认排期/).count(), 0);
  await btn(dialog, "关闭").click();
  const undo = async (previous) => {
    const restored = p.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await p.keyboard.press(
      process.platform === "darwin" ? "Meta+z" : "Control+z",
    );
    assert.equal((await restored).status(), 200);
    assert.deepEqual((await call("read")).data, previous);
  };
  await undo(changed);
  console.log(
    "项目预览只补当前项目缺失日期，依赖传递、日期重算、版本过期、单次保存与系统撤销通过",
  );
  const original = await call("read");
  await configure(p);
  await datedTab.click();
  await chooseTask(dialog, dated).check();
  await btn(dialog, "预览排期").click();
  const fixed = row(dated.id);
  assert.match(await fixed.innerText(), /暂不安排/);
  assert.match(await fixed.innerText(), /候选成员/);
  assert.equal(await btn(dialog, /确认排期/).count(), 0);
  assert.deepEqual((await call("read")).data, original.data);

  // 周宁 is already occupied on Jan 8. Do not move this task to a free day.
  await btn(dialog, "调整选择").click();
  await chooseMember(dialog, data.people[2]).check();
  await btn(dialog, "预览排期").click();
  assert.match(await fixed.innerText(), /暂不安排/);
  assert.equal(await btn(dialog, /确认排期/).count(), 0);
  await btn(dialog, "调整选择").click();
  const available = data.people[5];
  await chooseMember(dialog, available).check();
  await btn(dialog, "预览排期").click();
  assert.match(await fixed.innerText(), /仅指派负责人/);
  assert.match(await fixed.innerText(), /苏晴/);
  assert.match(await fixed.innerText(), /2027-01-08[\s\S]*2027-01-13/);
  await fixed.getByText("逐日投入（人日）").click();
  await fixed.locator("details span").first().waitFor();
  assert.deepEqual(await fixed.locator("details span").allTextContents(), [
    "2027-01-08 0.25",
    "2027-01-11 暂停",
    "2027-01-12 1",
    "2027-01-13 0.75",
  ]);
  assert.equal((await call("read")).revision, original.revision);
  await btn(dialog, "确认排期 1 项").click();
  await dialog.waitFor({ state: "hidden" });
  const matched = await call("read");
  const onlyOwner = structuredClone(original.data);
  onlyOwner.projects[0].rootTasks.find((t) => t.id === dated.id).owner =
    available.id;
  assert.equal(matched.revision, original.revision + 1);
  assert.deepEqual(matched.data, onlyOwner);
  await undo(original.data);
  console.log(
    "已排期项无候选或人力不足时不改期，有合适候选时保留逐日投入且仅指派负责人",
  );
  await p.goto(url + "/?group=demo&project=gamma");
  await btn(p, "排期工具").click();
  assert.ok(await btn(p, "设置自动排期").isDisabled());
  const phone = await client(true);
  await phone.goto(url);
  const mobile = await preview(phone);
  await fits(mobile);
  await btn(mobile, "调整选择").tap();
  await btn(mobile, "清空执行项").tap();
  await chooseTask(mobile, upstream).tap();
  await btn(mobile, /^候选成员/).tap();
  assert.ok(
    await mobile
      .getByRole("region", { name: "候选成员" })
      .evaluate((el) => el === document.activeElement),
  );
  await chooseMember(mobile, data.people[2]).tap();
  await btn(mobile, "预览排期").tap();
  assert.ok(await btn(mobile, "确认排期 1 项").isEnabled());
  await mobile.getByText("逐日投入（人日）").tap();
  await mobile
    .locator("details span")
    .filter({ hasText: /2027-01-18\s+0\.5/ })
    .waitFor();
  await fits(mobile);
  await btn(mobile, "关闭").tap();
  await phone.route("**/api/plan", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.me) json.me = { ...json.me, manager: false, projects: [] };
    await route.fulfill({ response, json });
  });
  await phone.reload();
  await preview(phone);
  assert.match(await mobile.innerText(), /只读/);
  assert.equal(await btn(mobile, "确认排期 2 项").count(), 0);
  await btn(mobile, "调整选择").tap();
  await btn(mobile, "清空执行项").tap();
  await chooseTask(mobile, upstream).tap();
  await chooseMember(mobile, data.people[2]).tap();
  await fits(mobile);
  await btn(mobile, "预览排期").tap();
  await fits(mobile);
  assert.match(await mobile.locator("[data-auto-task]").innerText(), /周宁/);
  assert.equal(await btn(mobile, /确认排期/).count(), 0);
  await btn(mobile, "调整选择").tap();
  await btn(mobile, "清空执行项").tap();
  await btn(mobile, "已排期未指派").tap();
  await btn(mobile, "全选执行项").tap();
  assert.ok(await chooseTask(mobile, dated).isChecked());
  const scheduledDates = mobile.locator(
    ".autoPickList li[data-selected=true] time",
  );
  assert.deepEqual(await scheduledDates.allTextContents(), [
    "2027-01-08",
    "2027-01-13",
  ]);
  assert.ok(
    await scheduledDates.evaluateAll((dates) =>
      dates.every((d) => d.getClientRects().length === 1),
    ),
    "每个日期均须完整显示",
  );
  await btn(mobile, "未排期").tap();
  assert.ok(!(await chooseTask(mobile, upstream).isChecked()));
  await chooseTask(mobile, upstream).tap();
  await chooseMember(mobile, available).tap();
  await fits(mobile);
  await btn(mobile, "预览排期").tap();
  assert.equal(await mobile.locator("[data-auto-task]").count(), 2);
  assert.match(
    await mobile.locator('[data-auto-task="dated"]').innerText(),
    /仅指派负责人/,
  );
  await fits(mobile);
  assert.equal(await btn(mobile, /确认排期/).count(), 0);
  assert.deepEqual((await call("read")).data, changed);
  await phone.close();
  console.log("320px 自动排期预览、只读限制与取消通过");

  const batch = structuredClone(changed);
  const temporary = {
    ...data.people[1],
    id: "tempCandidate",
    name: "临时候选",
  };
  batch.people.push(temporary);
  const independent = (id, name) => ({
    id,
    name,
    owner: "",
    start: "",
    days: 1,
    rate: 1,
  });
  const a = independent("batchA", "执行项甲");
  const b = independent("batchB", "执行项乙");
  batch.projects[0].rootTasks.push(a, b);
  const datedOnly = { ...dated, id: "datedOnly", name: "仅待指派" };
  batch.projects[2].rootTasks = [datedOnly];
  await seed(batch, (await call("read")).revision);
  const before = await call("read");
  await p.goto(url);
  await configure(p);
  await dialog.getByLabel("最早开始日期").fill("2027-01-11");
  // Reverse tree order. 周宁 has no free time on Jan 11–15, then 0.5 on Jan 18.
  await chooseTask(dialog, b).check();
  await chooseTask(dialog, a).check();
  await dialog.getByRole("searchbox", { name: "搜索成员" }).fill("后端");
  await chooseMember(dialog, data.people[2]).check();
  await p.keyboard.press(
    process.platform === "darwin" ? "Meta+z" : "Control+z",
  );
  assert.ok(!(await chooseMember(dialog, data.people[2]).isChecked()));
  await btn(dialog, "重做选择").click();
  assert.ok(await chooseMember(dialog, data.people[2]).isChecked());
  await btn(dialog, "预览排期").click();
  assert.equal(await dialog.locator("[data-auto-task]").count(), 2);
  const firstSlot = /2027-01-18[\s\S]*2027-01-19/;
  const secondSlot = /2027-01-19[\s\S]*2027-01-20/;
  assert.match(await row(b.id).innerText(), firstSlot);
  assert.match(await row(a.id).innerText(), secondSlot);
  await btn(dialog, "调整选择").click();
  assert.ok(await chooseMember(dialog, data.people[2]).isChecked());
  await btn(dialog, "上移 " + a.name).click();
  await btn(dialog, "预览排期").click();
  assert.match(await row(a.id).innerText(), firstSlot);
  assert.match(await row(b.id).innerText(), secondSlot);
  for (const t of [a, b]) assert.match(await row(t.id).innerText(), /周宁/);
  assert.equal((await call("read")).revision, before.revision);
  await apply.click();
  await dialog.waitFor({ state: "hidden" });
  const assigned = await call("read");
  const anticipated = structuredClone(before.data);
  for (const t of anticipated.projects[0].rootTasks) {
    if (t.id !== a.id && t.id !== b.id) continue;
    t.owner = data.people[2].id;
    t.start = t.id === a.id ? "2027-01-18" : "2027-01-19";
    t.profile = [0.5];
  }
  assert.equal(assigned.revision, before.revision + 1);
  assert.deepEqual(assigned.data, anticipated);
  await undo(before.data);
  await configure(p);
  await chooseTask(dialog, a).check();
  await chooseMember(dialog, temporary).check();
  await btn(dialog, "预览排期").click();
  assert.match(await row(a.id).innerText(), /临时候选/);
  // A lost candidate requires a new review, never silently switch to dates only.
  batch.people.pop();
  await seed(batch, (await call("read")).revision);
  await btn(dialog, "重新计算").waitFor();
  assert.ok(await btn(dialog, "确认排期 1 项").isDisabled());
  await btn(dialog, "重新计算").click();
  assert.equal(await btn(dialog, /确认排期/).count(), 0);
  assert.ok(await chooseTask(dialog, a).isChecked());
  assert.equal(await chooseMember(dialog, temporary).count(), 0);
  assert.ok(await dialog.getByRole("alert").isVisible());
  assert.ok(await btn(dialog, "撤销选择").isDisabled());
  assert.deepEqual((await call("read")).data, batch);
  await p.goto(url + "/?group=demo&project=gamma");
  await configure(p);
  assert.equal(await datedTab.getAttribute("aria-pressed"), "true");
  assert.ok(await chooseTask(dialog, datedOnly).isVisible());
  assert.ok(!(await chooseTask(dialog, datedOnly).isChecked()));

  // A concurrent date edit changes the action from scheduling to assignment.
  // Require an explicit new selection, even if a candidate remains available.
  const editor = await browser.newContext();
  const { code } = await call("invite", {
    revision: (await call("read")).revision,
  });
  const registration = await editor.request.post(url + "/member", {
    headers: { origin: url },
    maxRedirects: 0,
    form: {
      mode: "register",
      name: "排期协作者",
      password: crypto.randomUUID(),
      code,
    },
  });
  assert.equal(registration.status(), 303);
  const group = await call("read");
  await call("grant", {
    id: group.members.find((member) => member.name === "排期协作者").id,
    revision: group.revision,
    projects: ["alpha"],
    manager: false,
  });
  await p.goto(url + "/?group=demo&project=alpha");
  await configure(p);
  await chooseTask(dialog, a).check();
  await chooseMember(dialog, available).check();
  await btn(dialog, "预览排期").click();
  assert.ok(await btn(dialog, "确认排期 1 项").isEnabled());
  const remote = await call("read", {}, editor.request);
  remote.data.projects[0].rootTasks.find((t) => t.id === a.id).start =
    "2027-01-08";
  await seed(remote.data, remote.revision, editor.request);
  await btn(dialog, "重新计算").waitFor();
  assert.ok(await btn(dialog, "确认排期 1 项").isDisabled());
  await btn(dialog, "重新计算").click();
  assert.ok(await dialog.getByRole("alert").isVisible());
  assert.ok(await btn(dialog, "预览排期").isDisabled());
  assert.ok(await chooseMember(dialog, available).isChecked());
  await datedTab.click();
  assert.ok(!(await chooseTask(dialog, a).isChecked()));
  assert.deepEqual((await call("read")).data, remote.data);
  await editor.close();
  console.log("协作者填入排期后，重新计算会取消原选择并保留候选成员");
  assert.deepEqual(errors, []);
  console.log("所选范围、勾选顺序、调整优先级、跨项目人力避让与整批撤销通过");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
  Date.now = realNow;
}
