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
const from = "2027-01-29",
  to = "2027-02-03";

async function checkLandscapeFocus(page, form) {
  const hidden = [];
  for (const [width, height] of [
    [568, 320],
    [667, 375],
  ]) {
    await page.setViewportSize({ width, height });
    for (const key of ["Tab", "Shift+Tab"]) {
      const visited = [];
      // Native date controls can take several Tab presses per field.
      for (let i = 0; i < 16 && visited.length < 5; i++) {
        if (i)
          await page.keyboard.press(engine === "webkit" ? "Alt+" + key : key);
        const state = await form.evaluate(async (el) => {
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          );
          const active = document.activeElement;
          const box = active.getBoundingClientRect();
          const x = box.left + box.width / 2;
          return {
            index: [...el.elements].indexOf(active),
            label:
              active.labels?.[0]?.firstChild.textContent.trim() ??
              active.textContent,
            visible: [box.top + 2, box.bottom - 2].every((y) =>
              active.contains(document.elementFromPoint(x, y)),
            ),
          };
        });
        if (visited.at(-1) === state.index) continue;
        visited.push(state.index);
        if (!state.visible) hidden.push([width, key, state.label]);
      }
      assert.deepEqual(
        visited,
        key === "Tab" ? [0, 1, 2, 3, 4] : [4, 3, 2, 1, 0],
      );
    }
  }
  assert.deepEqual(hidden, [], "横屏键盘焦点不应被面板或底栏遮挡");
}

let browser;
mock.timers.enable({ apis: ["Date"], now: stamp });
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await browserType.launch({
    executablePath: engine === "chromium" ? process.env.CHROME_PATH : undefined,
  });
  for (const mode of [
    "crossMonth",
    "receipt",
    "tail",
    "calendar",
    "existing",
    "owner",
    "removed",
    "rate",
    "invalid",
    "blankFrom",
    "blankTo",
    "view",
  ]) {
    const existing = ["existing", "rate", "crossMonth"].includes(mode);
    const makeup = mode === "calendar" || mode === "existing";
    const page = await browser.newPage(
      mode === "calendar"
        ? { hasTouch: true, isMobile: engine !== "firefox" }
        : {},
    );
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date(stamp));
    await signIn(page, server);
    const post = async (data) => {
      const response = await page.request.post(origin + "/api/plan", {
        headers: { origin, "x-shixu": "1" },
        data,
      });
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    };
    const { id: group } = await post({
      op: "create",
      name: "固定投入核对" + mode,
    });
    const read = () => post({ op: "read", group });
    const save = (data, revision) =>
      post({
        op: "save",
        group,
        data,
        revision,
        action: "固定投入核对",
        featureTree: true,
        resources: true,
        planning: true,
        phaseDependencies: true,
        phaseDeadlines: true,
        studio: true,
      });
    const data = sample(),
      project = data.projects[0];
    data.projects = [project];
    data.calendar = {};
    Object.assign(project, {
      from: "2027-01-04",
      to: "2027-03-31",
      features: [],
      phases: [],
      marks: [],
      rootTasks: [..."abcd"].map((id, i) => ({
        id,
        name: "任务" + id,
        owner: ["p2", "p0", "p0", ""][i],
        start: "",
        days: 1,
        rate: 1,
      })),
      studio: { order: [..."abcd"], batches: [["a"], ["b"], ["c"]], fixed: [] },
    });
    if (existing) {
      Object.assign(project.rootTasks[1], {
        start: from,
        days: 0.3,
        rate: 0.3,
      });
      project.studio.batches.splice(1, 1);
      project.studio.fixed.push({ id: "b", from, to: "2027-01-31", rate: 0.3 });
    }
    await save(data, (await read()).revision);
    const before = await read();
    await page.goto(origin + "/?group=" + group + "&project=" + project.id);
    const dialog = page.getByRole("dialog", { name: "沉浸排期", exact: true });
    const button = (name) => dialog.getByRole("button", { name, exact: true });
    const row = (id) => dialog.locator('[data-studio-task="' + id + '"]');
    const fields = [
      "固定投入负责人",
      "固定开始日期",
      "固定结束日期",
      "每工作日投入（人日）",
    ].map((label) => dialog.getByLabel(label));
    const values = () => Promise.all(fields.map((f) => f.inputValue()));
    const openForm = async (id) => {
      if (existing && id === "b")
        return row(id).locator(".studioFixed").click();
      await row(id).locator(".studioName").click();
      await button("单项操作").click();
      await button("将本项设为固定投入").click();
    };
    const submit = async () => {
      await button("预览更改").click();
      await button("确认保存").click();
    };
    await page.getByRole("button", { name: "沉浸排期", exact: true }).click();
    if (mode === "crossMonth") {
      const target = row("b");
      const bar = target.locator(".studioBar");
      await page.setViewportSize({ width: 844, height: 390 });
      await bar.press("Enter");
      await fields[0].waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      const next = "2027-02-05";
      await fields[2].fill(next);
      await fields[1].fill(next);
      await button("应用固定投入").press("Enter");
      const jump = target.locator(".studioOutside");
      assert.equal(await jump.innerText(), "2/5 →");
      assert.ok(await jump.evaluate((el) => el.matches(":focus")));
      await page.keyboard.press("Enter");
      await bar.waitFor();
      assert.ok(
        await target.evaluate((row) => row.contains(document.activeElement)),
      );
      assert.ok(
        await bar.evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(x + width / 2, y + height / 2),
          );
        }),
      );
      assert.equal((await read()).revision, before.revision);
      await submit();
      await dialog.waitFor({ state: "hidden" });
      const after = await read();
      assert.equal(after.revision, before.revision + 1);
      assert.deepEqual(after.data.projects[0].studio.fixed, [
        { id: "b", from: next, to: next, rate: 0.3 },
      ]);
      await page.close();
      continue;
    }
    if (mode === "existing") {
      const bar = row("b").locator(".studioBar");
      for (const close of ["Escape", "关闭操作面板"]) {
        await page.setViewportSize({ width: 844, height: 390 });
        await bar.press("Enter");
        await fields[0].waitFor();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForFunction(
          () => document.querySelector(".studioView").clientWidth <= 390,
        );
        if (close === "Escape") await page.keyboard.press(close);
        else await button(close).click();
        await fields[0].waitFor({ state: "hidden" });
        const visible = await bar.evaluate(async (el) => {
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          );
          const { x, y, width, height } = el.getBoundingClientRect();
          return (
            document.activeElement === el &&
            el.contains(
              document.elementFromPoint(x + width / 2, y + height / 2),
            )
          );
        });
        assert.ok(visible, close + " 后原固定条应可见且持有焦点");
      }
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    const invalid = ["invalid", "blankFrom", "blankTo"].includes(mode);
    const late = ["receipt", "tail", "view"].includes(mode) || invalid;
    let pending,
      writes = 0;
    await page.route("**/api/plan", (route) => {
      const body = route.request().postDataJSON();
      if (body.op === "save") {
        writes++;
        if (late && writes === 1) {
          pending = body;
          return route.abort("failed");
        }
      }
      return route.continue();
    });
    if (late) {
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill("2027-01-18");
      await button("确认落位").click();
      await submit();
      await dialog.locator("[data-save-pending=true]").waitFor();
      await page.keyboard.press("Escape");
    }
    if (mode === "tail")
      await row("c").locator(".studioRank").press("ArrowDown");
    await openForm("b");
    const summary = dialog.locator(".studioForm");
    const expected = [
      "p1",
      mode === "blankFrom" ? "" : from,
      mode === "blankTo" ? "" : to,
      mode === "invalid" ? "0.123" : mode === "tail" ? ".23" : "0.23",
    ];
    if (mode !== "view") {
      await fields[0].selectOption(expected[0]);
      await fields[1].fill(expected[1]);
      await fields[2].fill(expected[2]);
      await fields[3].fill("");
      await fields[3].pressSequentially(expected[3]);
      assert.deepEqual(await values(), expected);
      assert.equal(await button("应用固定投入").isDisabled(), invalid);
      if (!invalid)
        assert.match(
          await summary.innerText(),
          /4 个工作日 × 0\.23 = 0\.92 人日/,
        );
    }

    // Release A's original request only after the form for B is open.
    if (late) await post(pending);
    else {
      const next = before.data,
        p = next.projects[0];
      if (makeup) next.calendar["2027-01-30"] = true;
      if (mode === "owner") p.rootTasks[1].owner = "p2";
      if (mode === "rate") {
        p.studio.fixed[0].rate = 0.4;
        Object.assign(p.rootTasks[1], { days: 0.4, rate: 0.4 });
      }
      if (mode === "removed") {
        p.rootTasks.splice(1, 1);
        p.studio.order.splice(1, 1);
        p.studio.batches.splice(1, 1);
      }
      await save(next, before.revision);
    }
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    if (mode === "view") {
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(writes, 1);
      assert.equal(latest.revision, before.revision + 1);
      assert.equal(latest.data.projects[0].rootTasks[0].start, "2027-01-18");
      assert.deepEqual(latest.data.projects[0].studio.fixed, []);
      await page.close();
      continue;
    }
    await page.waitForFunction(
      () =>
        !document.querySelector(".planningStudio[open]") ||
        document
          .querySelector(".planningStudio")
          ?.innerText.includes("核对新版本"),
    );
    assert.ok(await dialog.isVisible(), mode + " 更新不应关闭未应用的固定投入");
    assert.ok(await fields[0].isHidden(), mode + " 重新核对前应收起旧表单");
    assert.ok(
      await button("核对新版本").evaluate((el) => el.matches(":focus")),
      mode + " 收起表单后键盘焦点应在核对按钮",
    );
    if (mode === "calendar")
      await page.setViewportSize({ width: 568, height: 320 });
    await button("核对新版本").click();
    await button("重算并核对").click();
    const synced = await read();
    assert.equal(synced.revision, before.revision + 1);
    assert.deepEqual(
      synced.data.projects[0].studio.fixed,
      existing
        ? [
            {
              id: "b",
              from,
              to: "2027-01-31",
              rate: mode === "rate" ? 0.4 : 0.3,
            },
          ]
        : [],
    );
    if (mode === "existing")
      assert.equal(synced.data.projects[0].rootTasks[1].days, 0.6);
    assert.equal(writes, Number(late));
    if (mode === "owner" || mode === "removed" || mode === "rate") {
      assert.ok(await fields[0].isHidden(), mode + " 不应套用原表单");
      const message = await dialog.getByText(/未套用原固定投入/).innerText();
      for (const text of [
        "任务b",
        data.people.find((p) => p.id === "p1").name,
        from,
        to,
        "0.23",
      ])
        assert.ok(message.includes(text), message);
      await openForm(mode === "removed" ? "c" : "b");
      assert.equal(
        await fields[0].inputValue(),
        mode === "owner" ? "p2" : "p0",
      );
      assert.equal(
        await fields[3].inputValue(),
        mode === "rate" ? "0.4" : "0.1",
      );
      assert.equal(await fields[2].inputValue(), "2027-01-31");
      await page.close();
      continue;
    }
    assert.ok(await fields[0].isVisible(), mode + " 重算后应自动恢复固定投入");
    if (mode === "calendar") {
      await checkLandscapeFocus(page, summary);
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    assert.deepEqual(await values(), expected);
    if (invalid) {
      assert.ok(await button("应用固定投入").isDisabled());
      if (mode === "blankFrom") await fields[1].fill(from);
      else if (mode === "blankTo") await fields[2].fill(to);
      else await fields[3].fill("0.23");
    }
    const days = makeup ? 1.15 : 0.92;
    assert.ok(
      (await summary.innerText()).includes(
        (makeup ? 5 : 4) + " 个工作日 × 0.23 = " + days + " 人日",
      ),
    );
    await button("应用固定投入").click();
    await openForm("c");
    assert.equal(await fields[0].inputValue(), "p0");
    assert.equal(await fields[3].inputValue(), "0.1");
    assert.notEqual(await fields[2].inputValue(), to);
    await page.keyboard.press("Escape");
    assert.equal((await read()).revision, synced.revision);
    await submit();
    await dialog.waitFor({ state: "hidden" });
    const saved = await read(),
      p = saved.data.projects[0];
    assert.equal(writes, Number(late) + 1);
    assert.equal(saved.revision, synced.revision + 1);
    assert.deepEqual(p.studio.fixed, [{ id: "b", from, to, rate: 0.23 }]);
    assert.deepEqual(p.studio.order, [...(mode === "tail" ? "abdc" : "abcd")]);
    assert.deepEqual(
      p.rootTasks.map((t) => t.start),
      [late ? "2027-01-18" : "", from, "", ""],
    );
    assert.equal(p.rootTasks[1].owner, "p1");
    assert.equal(p.rootTasks[1].days, days);
    await page.close();
  }
  console.log(
    "固定投入保留有效或待修正的输入，按最新日历计算，改派或删除任务时揭示冲突，仅查看不阻止关闭",
  );
} finally {
  mock.timers.reset();
  await browser?.close();
  server.closeAllConnections();
  server.close();
  db.close();
}
