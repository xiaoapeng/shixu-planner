// One browser profile, two users, two projects. Nothing writes to the plan.
import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { withGroup } from "../qa/whitebox-group.mjs";

await withGroup(async ({ page, url, api, group, read, seed }) => {
  const data = sample();
  data.calendar = {};
  Object.assign(data.projects[0].features[0].tasks[0], {
    days: 13,
    delivery: {
      unit: "work",
      testDays: 10,
      strategy: "custom",
      repair: 1,
      profile: Array(10).fill(0.1),
    },
  });
  await seed(data);
  const { code } = await api("invite", {
    group,
    revision: (await read()).revision,
  });
  const guest = await page.context().browser().newPage();
  const registered = await guest.request.post(url + "/member", {
    headers: { origin: url },
    form: {
      mode: "register",
      code,
      name: "协作者",
      password: crypto.randomUUID(),
    },
    maxRedirects: 0,
  });
  assert.equal(registered.status(), 303);
  const admin = await read();
  await api("grant", {
    group,
    revision: admin.revision,
    id: admin.members.find((m) => m.name === "协作者").id,
    projects: ["alpha"],
  });
  const { revision, me } = await read();
  const ctx = await page.context().browser().newContext();
  const cookies = await page.context().cookies();
  await ctx.addCookies(cookies);
  const alt = await guest.context().cookies();
  await guest.close();
  let tab = await ctx.newPage();
  tab.setDefaultTimeout(5000);
  const go = (view = "", project = "alpha") =>
    tab.goto(url + "/?" + new URLSearchParams({ group, project, view }));
  const click = (selector, name) =>
    tab.locator(selector).getByRole("button", { name, exact: true }).click();
  async function mode(selector, expected) {
    const buttons = tab.locator(selector);
    await buttons.first().waitFor();
    assert.deepEqual(
      await buttons.locator("button.on").allTextContents(),
      expected ? [expected] : [],
    );
  }
  const schedule = ".toolbar .segments";
  const workload = ".loadHeader > .flex:first-child .segments";
  const studio = ".studioZoom .segments";
  async function openStudio() {
    await tab.locator('button[aria-label="沉浸排期"]:visible').click();
    await tab.locator(".studioCalendar").waitFor();
  }
  async function curves() {
    await tab.locator('[data-tree-id="at0"] .childName').click();
    await tab.locator(".repairDays").waitFor();
    await tab.locator(".waveDay").first().waitFor();
    return counts();
  }
  const counts = () =>
    tab.evaluate(() =>
      [".waveDay", ".repairDayBox"].map(
        (selector) => document.querySelectorAll(selector).length,
      ),
    );
  await go();
  await mode(schedule, "日");
  await click(schedule, "全局");
  await tab.reload();
  await mode(schedule, "全局");
  await go("", "beta");
  await mode(schedule, "全局");
  await go();
  await click(schedule, "日");
  await click(".toolbar", "放大时间轴");
  const ticks = () => tab.locator(".timeTicks > span").count();
  const cols = await ticks();
  assert.ok(cols > 2 && cols < 15);
  await tab.reload();
  await mode(schedule, "");
  assert.equal(await ticks(), cols, "刷新后保留自定义缩放");
  await click(schedule, "月");
  const legacyKey =
    "sx-zoom:sx-studio-" + JSON.stringify([me.id, group, "alpha"]);
  await tab.evaluate((key) => sessionStorage.setItem(key, "周"), legacyKey);
  await openStudio();
  await mode(studio, "周");
  await tab.close();
  tab = await ctx.newPage();
  tab.setDefaultTimeout(5000);
  await go("", "beta");
  await mode(schedule, "月");
  await click(".toolbar", "下一段");
  await mode(schedule, "月");
  await tab.goto(url + "/?group=demo&project=alpha");
  await mode(schedule, "月");
  await openStudio();
  await mode(studio, "周");
  if (ctx.browser().browserType().name() === "chromium") {
    const session = await ctx.newCDPSession(tab);
    await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    const days = tab.locator(".studioDays");
    const bounds = await days.boundingBox();
    const pinch = async (phase, radius) => {
      const touchPoints = radius
        ? [-1, 1].map((dir, index) => ({
            x: bounds.x + bounds.width / 2 + dir * radius,
            y: bounds.y + bounds.height / 2,
            id: index + 1,
          }))
        : [];
      await session.send("Input.dispatchTouchEvent", {
        type: "touch" + phase,
        touchPoints,
      });
      await tab.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      );
    };
    const columns = () => days.locator("button").count();
    const weekly = await columns();
    await pinch("Start", 50);
    await pinch("Move", 100);
    assert.ok((await columns()) < weekly);
    await pinch("Move", 50);
    await pinch("End");
    assert.equal(await columns(), weekly);
    await tab.reload();
    await openStudio();
    await mode(studio, "周");
    await pinch("Start", 50);
    await pinch("Move", 100);
    await pinch("End");
    const zoomed = await columns();
    assert.ok(zoomed < weekly);
    await tab.reload();
    await openStudio();
    assert.equal(await columns(), zoomed, "双指缩放后刷新仍按手动列数显示");
    await session.detach();
  }
  await click(studio, "日");
  await tab.reload();
  await openStudio();
  await mode(studio, "日");
  await go("workload");
  await mode(workload, "双周");
  await click(".loadHeader", "放大时间轴");
  const workloadCols = await ticks();
  assert.ok(workloadCols >= 3 && workloadCols < 10);
  await tab.reload();
  await mode(workload, "");
  assert.equal(await ticks(), workloadCols, "刷新保留人力时间轴列宽");
  await click(workload, "月");
  await tab.reload();
  await mode(workload, "月");
  await go("tree");
  const initial = await curves();
  await click(".waveTitle", "放大时间轴");
  const [daily, repair] = await counts();
  assert.ok(daily < initial[0]);
  assert.equal(repair, initial[1]);
  await tab.locator(".repairDays").hover();
  await tab.keyboard.down("Control");
  await tab.mouse.wheel(0, -100);
  await tab.keyboard.up("Control");
  await tab.waitForFunction(
    (n) => document.querySelectorAll(".repairDayBox").length < n,
    repair,
  );
  const adjusted = await counts();
  assert.equal(adjusted[0], daily);
  await tab.reload();
  assert.deepEqual(await curves(), adjusted);
  await tab.goto("about:blank");
  await ctx.clearCookies();
  await ctx.addCookies(alt);
  const response = await ctx.request.post(url + "/api/plan", {
    headers: { origin: url, "x-shixu": "1" },
    data: { op: "read", group },
  });
  assert.ok(response.ok());
  assert.notEqual((await response.json()).me.id, me.id);
  await go();
  await mode(schedule, "日");
  await openStudio();
  await mode(studio, "");
  await click(studio, "全局");
  await go("workload");
  await mode(workload, "双周");
  await go("tree");
  assert.deepEqual(await curves(), initial);
  await tab.goto("about:blank");
  await ctx.clearCookies();
  await ctx.addCookies(cookies);
  await go();
  await mode(schedule, "月");
  await openStudio();
  await mode(studio, "日");
  await go("workload");
  await mode(workload, "月");
  await go("tree");
  assert.deepEqual(await curves(), adjusted);
  assert.equal((await read()).revision, revision);
  await tab.close();
  console.log("五处缩放独立保留，刷新、旧标签迁移、重开、跨项目和账号隔离通过");
});
