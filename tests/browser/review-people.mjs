import assert from "node:assert/strict";
import { once } from "node:events";
import { signIn } from "../session-client.mjs";
import { owner } from "../../portable/factory.mjs";
import { makeServer } from "../../portable/server.mjs";
import { connect } from "../../portable/sqlite.mjs";
import { handle } from "../../src/server/service.ts";
import { splitEffort } from "../../src/domain/treeActions.ts";

const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const db = connect(":memory:");
const server = makeServer(db);
let browser;

async function plan(op, options = {}) {
  const res = await handle(db, owner, { op, group: "demo", ...options }, "");
  const value = await res.json();
  assert.equal(res.status, 200, value.error);
  return value;
}

async function prepare() {
  const { data, revision } = await plan("read");
  const save = async (revision) =>
    (
      await plan("save", {
        revision,
        data,
        viewer: owner.id,
        planning: true,
        resources: true,
        dualDelivery: true,
        featureTree: true,
        dependencyTree: true,
      })
    ).revision;
  const p = data.projects.find((p) => p.id === "alpha");
  data.people.find((person) => person.id === "p0").name = "周宁";
  p.to = "2027-04-30";
  const task = (id, name, owner, days, start) => ({
    id,
    name,
    owner,
    days,
    start: start && "2027-" + start,
    rate: 1,
  });
  const integration = task("api", "车控接口联调", "p5", 6.25, "01-04");
  const logs = task("logs", "日志回放", "p1", 2, "01-18");
  const verify = task("verify", "设备指纹验证", "", 2, "01-20");
  const check = task("check", "固件验收", "p3", 2, "03-08");
  const unplanned = task("unplanned", "未排期的升级演练", "p7", 3.25, "");
  const controls = { id: "controls", name: "整车控制", color: 1, tasks: [] };
  const release = {
    id: "release",
    name: "发布保障",
    color: 2,
    tasks: [logs, unplanned],
  };
  p.features = [
    controls,
    {
      id: "bus",
      parentId: controls.id,
      name: "总线",
      color: 1,
      tasks: [integration],
    },
    release,
  ];
  const api = {
    id: "interface",
    name: "接口",
    color: 1,
    parentId: "left",
    tasks: [task("joint", "协议联调", "p4", 0, "")],
  };
  api.tasks[0].mode = "unknown";
  p.features.push(
    { id: "left", name: "平台", color: 1, tasks: [] },
    { id: "right", name: "平台", color: 2, tasks: [] },
    api,
  );
  p.rootTasks = [verify, check, task("sign", "版本签名", "p4", 5, "04-06")];
  const support = {
    id: "support",
    name: "试运行支持",
    owner: "p3",
    scope: "custom",
    from: "2027-02-22",
    to: "2027-02-26",
    mode: "fixed",
    days: 1.25,
  };
  p.overheads = [support];
  const original = await save(revision);
  Object.assign(integration, { owner: "p0", days: 9.5 });
  const baseline = await save(original);
  api.parentId = "right";

  // 两版均排了四人。同名成员交接车控联调，陈宇和待分配两项等量互换。
  Object.assign(integration, { owner: "p2", days: 13.75, start: "2027-04-12" });
  // 日志回放转到整车控制。发布保障只剩未排期的升级演练。
  release.tasks = [unplanned];
  unplanned.name = "升级回退演练";
  controls.tasks.push(logs);
  logs.owner = "";
  verify.owner = "p1";
  support.owner = "p2";
  // 许然改名，二月只有基线里的公共投入，当前计划只在三月有任务。
  data.people.find((person) => person.id === "p3").name = "许安";
  // 三月预算和负责人不变，仍须分别显示新增与移出的特性。
  Object.assign(check, { id: "bench", name: "台架回归" });
  const split = splitEffort(p, "sign", ["stage", "signoff"], 2, data.calendar);
  split.tasks[0].name = "准备签名";
  split.tasks[1].name = "复核签名";
  p.review = { original, baseline };
  await save(baseline);
  return p.review;
}

try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url =
    "http://127.0.0.1:" + server.address().port + "/?group=demo&project=alpha";
  const { original, baseline } = await prepare();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  for (const width of [1280, 320]) {
    const mobile = width === 320;
    if (mobile)
      await db.write(
        "UPDATE teams SET members=?,revision=revision+1 WHERE id='demo'",
        JSON.stringify([{ ...owner, manager: false, projects: [] }]),
      );
    const before = await plan("read");
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      hasTouch: mobile,
      isMobile: mobile,
    });
    page.setDefaultTimeout(5500);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (!request.url().endsWith("/api/plan")) return;
      const { op } = request.postDataJSON();
      if (!["list", "read", "poll", "version"].includes(op)) errors.push(op);
    });
    const button = (name, scope = page) =>
      scope.getByRole("button", { name, exact: true });
    const click = (target) => (mobile ? target.tap() : target.click());
    const area = page.locator(".rvPeople");
    const features = page.locator(".rvFeatureChanges");
    const shot = async (state) => {
      if (!process.env.REVIEW_SCREEN) return;
      // 留图前等待浏览器原生的触摸高亮淡出。
      if (mobile) await page.waitForTimeout(240);
      await page.screenshot({
        path: "work/review-people-" + width + "-" + state + ".png",
        fullPage: true,
      });
    };
    const fit = async () => {
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      for (const section of [area, features])
        assert.ok(
          await section.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          await section.getAttribute("class"),
        );
    };
    await signIn(page, server);
    await page.goto(url);
    await click(button("项目复盘"));
    const compared = (ref) =>
      page
        .locator(".rvPanel")
        .first()
        .getByText(new RegExp("对比 V" + ref + "\\b"))
        .waitFor();
    await compared(baseline);
    if (!(await area.count())) await shot("before");
    assert.equal(await area.count(), 1, "已读取批准基线，复盘缺少人力变化");
    await area.getByRole("heading", { name: "人力变化" }).waitFor();
    await features.getByRole("heading", { name: "特性变化" }).waitFor();
    if (mobile) {
      await button("查看项目基线").waitFor();
      assert.match(await page.locator(".rvCards").innerText(), /权限受限/);
      assert.equal(await button("更新基线").count(), 0);
    }
    const summary = area.locator(".rvManpowerSum");
    const detail = area.locator("details.rvPeopleDetail");
    const expand = async () => {
      if (!(await detail.evaluate((el) => el.open)))
        await click(detail.locator(":scope > summary"));
    };
    // 含未排期的 3.25 人日。先算人日差，再折算人月，避免显示值相减引入误差。
    const checkTotal = async (ref) => {
      const text = (await summary.innerText()).replace(/\s+/g, "");
      assert.match(text, /当前计划1\.345人月29\.25人日/);
      if (ref === baseline) {
        assert.match(text, /批准基线V\d+1\.149人月25人日/);
        assert.match(text, /较基线增加\+0\.195人月\+4\.25人日/);
      } else {
        assert.match(text, /立项基线V\d+1人月21\.75人日/);
        assert.match(text, /较基线增加\+0\.345人月\+7\.5人日/);
      }
    };
    await checkTotal(baseline);
    await fit();
    await shot("approved");
    const roots = features.locator("details.rvOverhead").filter({
      hasText: "按顶层特性汇总人力",
    });
    const checkRoots = async (ref) => {
      const toggle = roots.locator(":scope > summary");
      await click(toggle);
      const rows = roots.locator(":scope > .rvFeatureGrid:not(.rvCompareHead)");
      const amounts = async (name) => {
        const row = rows.filter({ hasText: name });
        await row.waitFor();
        return (await row.innerText()).replace(/\s+/g, "");
      };
      const car = await amounts("整车控制");
      assert.match(
        car,
        ref === original ? /0\.287人月6\.25人日/ : /0\.437人月9\.5人日/,
      );
      assert.match(car, /0\.724人月15\.75人日/);
      assert.ok(
        car.endsWith(ref === original ? "+0.437人月" : "+0.287人月"),
        car,
      );
      assert.match(
        await amounts("发布保障"),
        /0\.241人月5\.25人日.*0\.149人月3\.25人日−0\.092人月$/,
      );
      assert.doesNotMatch(await roots.innerText(), /总线|试运行支持/);
      await fit();
      if (ref === baseline) await shot("roots");
      await click(toggle);
    };
    await checkRoots(baseline);
    const featureRows = features.locator(
      ":scope > div > details.rvFeatureChange",
    );
    const first = featureRows.first().locator("summary");
    const firstText = (await first.innerText()).replace(/\s+/g, "");
    assert.match(firstText, /车控接口联调/);
    for (const value of ["9.5人日", "13.75人日", "0.437人月", "0.632人月"])
      assert.ok(firstText.includes(value), firstText);
    await click(first);
    const [prior, now] = await featureRows
      .first()
      .locator(".rvWorkList > div")
      .allInnerTexts();
    assert.match(prior, /周宁.*p0[\s\S]*2027-01-04/);
    assert.match(now, /周宁.*p2[\s\S]*2027-04-12/);
    await fit();
    await shot("features");
    await click(first);
    const featureSearch = features.locator('input[type="search"]');
    for (const id of ["left", "right"]) {
      await featureSearch.fill("平台 · 编号 " + id);
      assert.equal(await featureRows.count(), 1);
      const moved = await first.innerText();
      assert.match(moved, /协议联调/);
      assert.match(moved, /所属特性变化/);
      assert.match(
        moved,
        /平台 · 编号 left \/ 接口 → 平台 · 编号 right \/ 接口/,
      );
    }
    await click(first);
    const [source, destination] = await featureRows
      .locator(".rvWorkList > div")
      .allInnerTexts();
    assert.match(source, /平台 · 编号 left \/ 接口 \/ 协议联调/);
    assert.match(destination, /平台 · 编号 right \/ 接口 \/ 协议联调/);
    await fit();
    await featureSearch.fill("车控\u200b接口联调");
    assert.equal(await featureRows.count(), 1);
    assert.match(await first.innerText(), /车控接口联调/);
    for (const [name, kind] of [
      ["台架回归", /新增/],
      ["固件验收", /移出/],
    ]) {
      await featureSearch.fill(name);
      assert.equal(await featureRows.count(), 1);
      const text = await first.innerText();
      assert.ok(text.includes(name), text);
      assert.match(text, kind);
    }
    await featureSearch.fill("");
    await click(features.getByRole("button", { name: /人力增加/ }));
    assert.equal(await featureRows.count(), 1);
    assert.match(await first.innerText(), /车控接口联调/);
    const overhead = features.locator("details.rvOverhead").filter({
      hasText: "公共投入变化",
    });
    await click(overhead.locator(":scope > summary"));
    await click(overhead.locator(".rvFeatureChange > summary"));
    assert.match(await overhead.innerText(), /试运行支持[\s\S]*许然[\s\S]*p2/);
    await click(overhead.locator(":scope > summary"));

    await expand();
    const plot = area.locator(".rvCapacityPlot");
    const period = (label) =>
      plot.getByRole("button", { name: new RegExp(label) });
    const scope = area.locator(".rvPeopleScope");
    const people = area.locator("details.rvPerson");
    const summaries = people.locator("summary");
    const row = (name) =>
      people.filter({ has: page.locator("summary", { hasText: name }) });
    const search = area.locator('input[type="search"]');
    const only = area.getByRole("checkbox", { name: /仅看变化/ });
    const names = async () => (await summaries.allInnerTexts()).join("\n");
    await period("2027-01").waitFor();
    assert.equal(await plot.locator(".rvPeriod").count(), 4);
    assert.ok(await only.isChecked());
    assert.match(await area.innerText(), /待分配/);
    assert.match(await area.innerText(), /3\.25/);
    assert.match(await names(), /周宁.*p0/);
    assert.match(await names(), /周宁.*p2/);
    assert.doesNotMatch(await names(), /张明|方晨/);
    await click(only);
    await row("张明").waitFor();
    await click(row("张明").locator("summary"));
    const splitDetail = await row("张明").innerText();
    assert.match(splitDetail, /准备签名\s*2 人日/);
    assert.match(splitDetail, /复核签名\s*3 人日/);
    assert.match(splitDetail, /5 → 5 人日/);
    await fit();
    await click(only);
    await search.fill("周宁");
    assert.equal(await people.count(), 2);
    await search.fill("周\u200b宁");
    assert.equal(await people.count(), 2);
    await search.fill("p2");
    assert.equal(await people.count(), 1);
    const added = row("p2");
    if (mobile) await added.locator("summary").tap();
    else await added.locator("summary").press("Enter");
    await added
      .getByText(/车控接口联调/)
      .first()
      .waitFor();
    assert.match(await added.innerText(), /试运行支持/);
    await fit();
    await search.fill("");
    await click(row("陈宇").locator("summary"));
    for (const item of ["日志回放", "设备指纹验证"])
      assert.ok((await row("陈宇").innerText()).includes(item));
    assert.match(await row("陈宇").innerText(), /发布保障 \/ 日志回放/);
    await click(row("待分配").locator("summary"));
    const incoming = await row("待分配").innerText();
    assert.match(incoming, /整车控制 \/ 日志回放/);
    assert.doesNotMatch(incoming, /发布保障 \/ 日志回放/);
    await click(row("待分配").locator("summary"));
    await shot("members");

    if (mobile) await click(period("2027-02"));
    else {
      await period("2027-01").press("ArrowRight");
      assert.ok(
        await period("2027-02").evaluate((el) => el === document.activeElement),
      );
    }
    assert.match(await scope.innerText(), /2027-02[\s\S]*持平/);
    await checkTotal(baseline);
    assert.match(await names(), /许然/);
    assert.match(await names(), /p2/);
    assert.doesNotMatch(await names(), /p0|陈宇/);
    for (const keyword of ["许安", "许然", "p3"]) {
      await search.fill(keyword);
      assert.equal(await people.count(), 1);
      assert.match(await names(), /许安[\s\S]*原名\s*许然/);
    }
    await click(row("许安").locator("summary"));
    assert.match(
      await row("许安").innerText(),
      /试运行支持[\s\S]*1\.25\s*→\s*0\s*人日/,
    );
    assert.doesNotMatch(await row("许安").innerText(), /台架回归|固件验收/);
    await click(row("许安").locator("summary"));
    await search.fill("");
    await click(row("p2").locator("summary"));
    assert.match(await row("p2").innerText(), /试运行支持[\s\S]*1\.25\s*人日/);
    await shot("february");
    await fit();
    await click(button("未排期", area));
    assert.match(await scope.innerText(), /未排期/);
    assert.equal(await people.count(), 0);
    await click(only);
    await row("方晨").waitFor();
    await click(row("方晨").locator("summary"));
    assert.match(
      await row("方晨").innerText(),
      /基线[^]*未排期的升级演练[^]*当前[^]*升级回退演练/,
    );
    await fit();
    await click(only);
    await click(button("全周期", area));
    await row("p0").waitFor();
    await click(button("季度", area));
    await period("2027-Q1").waitFor();
    assert.equal(await plot.locator(".rvPeriod").count(), 2);
    await click(period("2027-Q2"));
    assert.match(await scope.innerText(), /2027-Q2[\s\S]*\+0\.632\s*人月/);
    await checkTotal(baseline);
    assert.match(await names(), /p2/);
    assert.doesNotMatch(await names(), /p0|许然|陈宇/);
    await fit();
    await click(button("全周期", area));
    await click(button("月度", area));
    await click(button("立项 V" + original));
    await compared(original);
    await checkTotal(original);
    await checkRoots(original);
    assert.match(await first.innerText(), /6\.25\s*人日/);
    await expand();
    await row("苏晴").waitFor();
    assert.doesNotMatch(await names(), /p0/);
    await click(button("批准 V" + baseline));
    await compared(baseline);
    await checkTotal(baseline);
    await checkRoots(baseline);
    assert.match(await first.innerText(), /9\.5\s*人日/);
    await expand();
    await row("p0").waitFor();
    assert.doesNotMatch(await names(), /苏晴/);
    await fit();
    await page.close();
    const after = await plan("read");
    assert.equal(after.revision, before.revision);
    assert.deepEqual(after.data, before.data);
    assert.deepEqual(errors, []);
  }
  console.log("项目复盘 · 总人月、特性增减、同名改派、月季切换与只读核对通过");
} finally {
  await browser?.close();
  server.close();
  db.close();
}
