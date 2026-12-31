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
const stamp = Date.parse("2027-01-14T12:00:00+08:00");
let browser;
mock.timers.enable({ apis: ["Date"], now: stamp });
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await browserType.launch({
    executablePath: engine === "chromium" ? process.env.CHROME_PATH : undefined,
  });
  const admin = await browser.newPage();
  await signIn(admin, server);
  const later = "2027-02-16";
  const lastDays = {};
  for (const { name, drag, changed, pan, anchor } of [
    { name: "调序后关闭表单", anchor: "escape" },
    { name: "调序后应用表单", anchor: "apply" },
    { name: "拖动日期尺", pan: true },
    { name: "原项目恢复" },
    { name: "改派核对", changed: true },
    { name: "拖动任务条", drag: ".studioBar" },
    { name: "拖动批次手柄", drag: ".studioHandle" },
  ]) {
    const page = await browser.newPage();
    const recheck = !!(changed || anchor);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.clock.setFixedTime(new Date(stamp));
    const post = async (data) => {
      const response = await admin.request.post(origin + "/api/plan", {
        headers: { origin, "x-shixu": "1" },
        data,
      });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    const { id: group } = await post({ op: "create", name });
    const read = () => post({ op: "read", group });
    const save = (data, revision, restoreDeleted) =>
      post({
        op: "save",
        group,
        data,
        revision,
        restoreDeleted,
        action: name,
        featureTree: true,
        resources: true,
        planning: true,
        phaseDependencies: true,
        phaseDeadlines: true,
        studio: true,
      });
    const data = sample();
    data.calendar = {};
    data.projects.length = 2;
    Object.assign(data.projects[0], {
      to: "2027-03-31",
      features: [],
      phases: [],
      marks: [],
      rootTasks: [..."abcd"].map((id) => ({
        id,
        name: "任务" + id,
        owner: id === "b" ? "p0" : "",
        start: "",
        days: 1,
        rate: 1,
      })),
      studio: { order: [..."abcd"], batches: [["b"]], fixed: [] },
    });
    if (anchor) {
      const project = data.projects[0];
      for (let i = 4; i < 224; i++) {
        const id = "x" + i;
        project.rootTasks.push({
          ...project.rootTasks[0],
          id,
          name: "任务" + i,
        });
        project.studio.order.push(id);
      }
    } else if (drag) {
      const project = data.projects[0];
      project.from = "2027-01-18";
      project.to = "2027-01-22";
      project.studio.batches.unshift(["a"]);
      Object.assign(project.rootTasks[0], { owner: "p2", start: project.from });
    }
    await save(data, (await read()).revision);
    const { code } = await post({
      op: "invite",
      group,
      revision: (await read()).revision,
    });
    const registration = await page.request.post(origin + "/member", {
      headers: { origin },
      maxRedirects: 0,
      form: { mode: "register", name, password: crypto.randomUUID(), code },
    });
    assert.equal(registration.status(), 303);
    const member = (state) => state.members.find((m) => m.name === name);
    const joined = await read();
    // The collaborator retains permission on the fallback project.
    await post({
      op: "grant",
      group,
      id: member(joined).id,
      revision: joined.revision,
      projects: ["alpha", "beta"],
    });
    const before = await read();
    await page.goto(origin + "/?group=" + group + "&project=alpha");
    const dialog = page.getByRole("dialog", { name: "沉浸排期", exact: true });
    const button = (name) => dialog.getByRole("button", { name, exact: true });
    const row = (id) => dialog.locator('[data-studio-task="' + id + '"]');
    const fields = [
      "固定投入负责人",
      "固定开始日期",
      "固定结束日期",
      "每工作日投入（人日）",
    ].map((label) => dialog.getByLabel(label));
    const expected = ["p2", "2027-01-29", "2027-02-03", "0.23"];
    const openForm = async () => {
      await row("b").locator(".studioName").click();
      await button("单项操作").click();
      await button("将本项设为固定投入").click();
    };
    const refresh = () =>
      page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const gate = Promise.withResolvers();
    let paused = false,
      writes = 0;
    await page.route("**/api/plan", async (route) => {
      const { op } = route.request().postDataJSON();
      if (op === "save") writes++;
      if (paused && (op === "read" || op === "poll")) await gate.promise;
      await route.continue();
    });
    await page.getByRole("button", { name: "沉浸排期", exact: true }).click();
    await row("c").locator(".studioRank").press("ArrowDown");
    const axis = dialog.locator("[data-axis-ruler]");
    const bounds = () =>
      axis.evaluate(async (el) => {
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        );
        return [el.dataset.first, el.dataset.last];
      });
    let ruler;
    if (pan) {
      const original = await bounds();
      const day = await axis
        .locator('[data-studio-day="2027-01-04"]')
        .boundingBox();
      ruler = { original, x: day.x + day.width / 2, y: day.y + day.height / 2 };
      await page.mouse.move(ruler.x, ruler.y);
      await page.mouse.down();
    } else if (drag) {
      await button("全局").click();
      assert.equal(await axis.getAttribute("data-last"), data.projects[0].to);
      const start = await row("a").locator(drag).boundingBox();
      const target = await axis
        .locator('[data-studio-day="2027-01-20"]')
        .boundingBox();
      const y = start.y + start.height / 2;
      await page.mouse.move(start.x + start.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width / 2, y, { steps: 4 });
      await dialog.locator("[data-gesture-active]").waitFor();
    } else {
      await openForm();
      await fields[0].selectOption(expected[0]);
      for (let i = 1; i < fields.length; i++) await fields[i].fill(expected[i]);
    }

    const reduced = structuredClone(before.data);
    reduced.projects.shift();
    await save(reduced, before.revision);
    await refresh();
    const notice = page
      .locator("dialog[open]")
      .filter({ hasText: "项目已更改" });
    await notice.waitFor();
    // The first move arrives after the original ruler has been detached.
    if (pan) await page.mouse.move(ruler.x - 96, ruler.y, { steps: 4 });
    if (drag || pan) await page.mouse.up();
    assert.deepEqual(await notice.getByRole("button").allTextContents(), [
      "关闭",
    ]);
    assert.equal(await fields[0].isVisible(), false);
    const duringPrompt = !changed && !drag && !pan && anchor !== "apply";
    const stay = page.getByRole("button", { name: "继续编辑", exact: true });
    if (duringPrompt) {
      await page.keyboard.press("Escape");
      await stay.waitFor();
    }
    if (changed) {
      await notice.getByRole("button", { name: "关闭" }).click();
      await stay.click();
      await notice.waitFor();
    }
    const missing = await read();
    assert.equal(missing.revision, before.revision + 1);
    assert.deepEqual(member(missing).projects, ["beta"]);
    assert.deepEqual(missing.data, reduced);
    assert.equal(writes, 0);

    // Deliver any changes made after restoration together with that version.
    paused = recheck;
    await save(before.data, missing.revision, true);
    const restored = await read();
    assert.deepEqual(restored.data, before.data);
    assert.deepEqual(member(restored).projects, ["alpha", "beta"]);
    assert.equal(restored.revision, missing.revision + 1);
    if (recheck) {
      const project = restored.data.projects[0];
      if (changed) project.rootTasks[1].owner = "p1";
      else project.studio.order.push(...project.studio.order.splice(1, 1));
      await save(restored.data, restored.revision);
    }
    gate.resolve();
    await refresh();
    if (duringPrompt) {
      await page.locator(".planningStudio .studioView").waitFor();
      await stay.press("Enter");
      const target = recheck ? button("核对新版本") : fields[0];
      assert.ok(
        await target.evaluate((control) => control === document.activeElement),
        "放弃提示期间恢复项目，继续编辑应回到当前表单或版本核对入口",
      );
    }
    await row("a").waitFor();
    if (recheck) {
      assert.ok(await fields[0].isHidden());
      assert.ok(await button("预览更改").isDisabled());
      await button("核对新版本").click();
      await button("重算并核对").click();
    }
    if (pan) {
      assert.deepEqual(
        { bounds: await bounds(), errors },
        { bounds: ruler.original, errors: [] },
        "日期尺消失后不得继续平移或捕获指针",
      );
    } else if (drag) {
      assert.equal(await dialog.locator("[data-gesture-active]").count(), 0);
      await row("b").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill(later);
      await button("确认落位").click();
      await button("全局").click();
      lastDays[name] = await axis.getAttribute("data-last");
    } else if (changed) {
      const warning = await dialog.getByText(/未套用原固定投入/).innerText();
      for (const value of ["任务b", "周宁", ...expected.slice(1)])
        assert.ok(warning.includes(value), warning);
      assert.ok(await fields[0].isHidden());
      await openForm();
      assert.equal(await fields[0].inputValue(), "p1");
      assert.equal(await fields[3].inputValue(), "0.1");
      await page.keyboard.press("Escape");
    } else {
      await fields[0].waitFor();
      assert.deepEqual(
        await Promise.all(fields.map((field) => field.inputValue())),
        expected,
      );
      assert.match(
        await dialog.locator(".studioForm").innerText(),
        /4 个工作日 × 0\.23 = 0\.92 人日/,
      );
      const form = dialog.locator(".studioForm");
      assert.ok(
        await form.evaluate((el) => el.contains(document.activeElement)),
        "恢复表单时看板不得抢焦",
      );
      if (anchor === "escape") await page.keyboard.press("Escape");
      else await button("应用固定投入").click();
      if (anchor) {
        await form.waitFor({ state: "hidden" });
        const state = await row("b")
          .locator(".studioName")
          .evaluate(async (el) => {
            await new Promise((done) =>
              requestAnimationFrame(() => requestAnimationFrame(done)),
            );
            const view = el.closest(".studioView");
            const box = el.getBoundingClientRect();
            const top = view
              .querySelector(".studioHead")
              .getBoundingClientRect().bottom;
            const bottom =
              view.querySelector(".studioBalance")?.getBoundingClientRect()
                .top ?? view.getBoundingClientRect().bottom;
            return {
              selected: el.getAttribute("aria-current") === "true",
              focused: el === document.activeElement,
              visible: box.top >= top && box.bottom <= bottom,
            };
          });
        assert.deepEqual(
          state,
          { selected: true, focused: true, visible: true },
          name + "应返回末行任务 B",
        );
      }
    }
    const order = restored.data.projects[0].studio.order.map((id) =>
      id === "c" ? "d" : id === "d" ? "c" : id,
    );
    assert.deepEqual(
      await dialog
        .locator("[data-studio-task]")
        .evaluateAll((rows) => rows.map((r) => r.dataset.studioTask)),
      order,
    );
    assert.ok(await button("撤销").isEnabled());
    const latest = await read();
    assert.equal(latest.revision, restored.revision + Number(recheck));
    assert.deepEqual(latest.data, restored.data);
    assert.equal(writes, 0);
    await button("预览更改").click();
    await button("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const final = await read();
    assert.equal(writes, 1);
    assert.equal(final.revision, latest.revision + 1);
    const project = latest.data.projects[0];
    project.studio.order = order;
    // Legacy single-item groups are normalized on the next studio save.
    project.studio.batches = [];
    if (drag) project.rootTasks[1].start = later;
    else if (!changed && !pan && anchor !== "escape") {
      const [owner, from, to] = expected;
      project.studio.fixed = [{ id: "b", from, to, rate: 0.23 }];
      Object.assign(project.rootTasks[1], {
        owner,
        start: from,
        rate: 0.23,
        days: 0.92,
      });
    }
    assert.deepEqual(final.data, latest.data);
    assert.deepEqual(errors, []);
    await page.close();
  }
  assert.deepEqual(
    lastDays,
    { 拖动任务条: later, 拖动批次手柄: later },
    "拖动中断后全局应覆盖新日期",
  );
  console.log(
    "项目缺失时禁止写入，恢复后保留调序、未应用的固定投入和日期范围，改派须核对，拖动中断后全局可继续扩展",
  );
} finally {
  mock.timers.reset();
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
