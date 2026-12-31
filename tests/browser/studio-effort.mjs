import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

const touch = process.env.WB_MOBILE === "1";

async function edit({ dialog, row }, id, keyboard = false) {
  if (touch) {
    await row(id).locator(".studioRank").tap();
    await dialog.getByRole("button", { name: /单项操作|管理批次/ }).tap();
  } else if (keyboard) {
    await row(id).locator(".studioName").press("Shift+F10");
  } else {
    await row(id).locator(".studioBar").click({ button: "right" });
  }
  const menu = touch
    ? dialog.getByRole("region", { name: "试排操作" })
    : dialog.getByRole("menu");
  await menu.waitFor();
  const option = menu.getByRole(touch ? "button" : "menuitem", {
    name: /改工作量/,
  });
  assert.equal(await option.count(), 1, "右键菜单应能修改选中项的工作量");
  if (touch) await option.tap();
  else await option.click();
  const field = dialog.getByRole("spinbutton", { name: /工作量（人日）/ });
  await field.waitFor();
  assert.ok(
    await field.evaluate(
      (el) =>
        el === document.activeElement &&
        el.selectionStart === 0 &&
        el.selectionEnd === el.value.length,
    ),
    "可直接键入新的工作量",
  );
  return field;
}

function sharedCapacity(p, data) {
  const b = p.rootTasks[1];
  Object.assign(b, { owner: "p2", start: "2027-01-08", days: 0.5, rate: 0.5 });
  data.projects.push({
    id: "ext",
    name: "并行项目",
    from: p.from,
    to: p.to,
    marks: [],
    phases: [],
    features: [],
    rootTasks: [{ ...b, id: "peer", name: "值守", start: "2027-01-11" }],
  });
}

await studio(
  (p, data) => {
    sharedCapacity(p, data);
    const [a, , c, d] = p.rootTasks;
    Object.assign(a, { owner: "p2", start: "2027-01-04" });
    Object.assign(c, { owner: "p0", start: "2027-01-06" });
    Object.assign(d, { owner: "p0", start: "2027-01-07", locked: true });
    p.rootTasks.push({ ...a, id: "e", name: "签字", mode: "event", days: 0 });
    p.studio = {
      order: [..."abcde"],
      batches: [["a", "b"]],
      fixed: [{ id: "c", from: c.start, to: c.start, rate: 1 }],
    };
  },
  async (fixture) => {
    const { btn, dialog, row, read, page, openStudio, save, rebase } = fixture;
    const original = await read();
    await row("b").locator(".studioName").click();
    const inspector = dialog.getByRole("region", { name: "特性详情" });
    await btn("改工作量", inspector).click();
    const estimate = dialog.getByRole("spinbutton", { name: "工作量（人日）" });
    await estimate.fill("2");
    await btn("取消").click();
    assert.ok(await btn("预览更改").isDisabled(), "取消输入不进入草稿");
    const field = await edit(fixture, "b");
    assert.equal(await field.inputValue(), "0.5");
    assert.ok(await btn("应用").isDisabled(), "不产生无变化的操作");
    await page.keyboard.type("1.25");
    const result = await dialog.locator(".studioEffortResult").innerText();
    assert.match(result, /仅调整本项/);
    assert.match(result, /2027-01-08 → 2027-01-12/);
    await btn("应用").click();
    const balance = dialog.locator('.studioBalance [title^="2027-01-11"]');
    assert.equal(await balance.textContent(), "0");
    assert.match(await row("b").innerText(), /1\.25 人日/);
    assert.match(await row("a").innerText(), /1 人日/);
    await btn("撤销").click();
    assert.equal(await balance.textContent(), "0.5");
    assert.ok(await btn("预览更改").isDisabled());
    await btn("重做").click();
    assert.equal(await balance.textContent(), "0");
    await btn("退出沉浸排期").click();
    await btn("保留并退出").click();
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    await openStudio();
    assert.match(await row("b").innerText(), /1\.25 人日/);
    assert.equal((await read()).revision, original.revision);
    // Only the other project's reservation changes. Replay must use its
    // latest load while retaining our new estimate and the original dates.
    const peer = structuredClone(original.data);
    Object.assign(peer.projects[1].rootTasks[0], { days: 0.25, rate: 0.25 });
    await save(peer);
    await rebase();
    await row("b").locator(".studioRank").click();
    assert.equal(await balance.textContent(), "0.25");
    for (const id of ["c", "d", "e"]) {
      await row(id).locator(".studioName").press("Shift+F10");
      const menu = dialog.getByRole("menu");
      await menu.waitFor();
      const option = menu.getByRole("menuitem", { name: /改工作量/ });
      assert.ok(!(await option.count()) || (await option.isDisabled()), id);
      await page.keyboard.press("Escape");
    }
    await btn("预览更改").click();
    const diff = await dialog.locator(".studioDiff").innerText();
    assert.match(diff, /任务b/);
    assert.match(diff, /2027-01-08 – 2027-01-12 · 1\.25 人日/);
    assert.equal((await read()).revision, original.revision + 1);
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, original.revision + 2);
    peer.projects[0].rootTasks[1].days = 1.25;
    assert.deepEqual(latest.data, peer, "同组和跨项目任务均保持原样");
  },
);

await studio(
  (p) => {
    Object.assign(p.rootTasks[0], {
      owner: "p2",
      days: 1.2,
      start: "2027-01-04",
      delivery: {
        unit: "work",
        testDays: 2,
        strategy: "custom",
        repair: 0.2,
        profile: [0, 0.2],
      },
    });
    p.studio = { order: [..."abcd"], batches: [], fixed: [] };
  },
  async (fixture) => {
    const { btn, dialog, read } = fixture;
    const original = await read();
    const input = await edit(fixture, "a", true);
    assert.equal(await input.inputValue(), "1.2");
    for (const value of ["", "0.19", "0.2", "1.234", "3001"]) {
      await input.fill(value);
      assert.ok(await btn("应用").isDisabled(), value);
    }
    await input.fill("2.2");
    assert.match(
      await dialog.locator(".studioEffortResult").innerText(),
      /开发 2 人日 · 修复预留 0\.2 人日/,
    );
    await btn("应用").click();
    await btn("预览更改").click();
    assert.match(await dialog.locator(".studioDiff").innerText(), /2\.2 人日/);
    assert.equal((await read()).revision, original.revision);
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, original.revision + 1);
    original.data.projects[0].rootTasks[0].days = 2.2;
    assert.deepEqual(latest.data, original.data, "保留测试期和逐日修复预留");
  },
);

await studio(
  () => {},
  async (fixture) => {
    const { btn, dialog, page, read, save, rebase } = fixture;
    const initial = await read();
    const input = await edit(fixture, "a", true);
    await input.fill("2.5");
    await input.press("Enter");
    await input.waitFor({ state: "hidden" });
    assert.ok(await btn("预览更改").isEnabled());
    assert.equal((await read()).revision, initial.revision);
    // A second editor estimated the same task before we could save.
    initial.data.projects[0].rootTasks[0].days = 3;
    await save(initial.data);
    await rebase();
    await dialog
      .getByText(/第 1 步未完成/)
      .first()
      .waitFor();
    await page.keyboard.press("Escape");
    assert.ok(await btn("预览更改").isDisabled());
    const latest = await read();
    assert.equal(latest.revision, initial.revision + 1);
    assert.deepEqual(latest.data, initial.data);
  },
);

// A pending field has no command to replay. Retain even unfinished input
// while distinguishing updates to capacity from an edit of the same task.
for (const mode of ["capacity", "invalid", "owner", "days"]) {
  await studio(
    (p, data) => {
      sharedCapacity(p, data);
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async (fixture) => {
      const { btn, dialog, page, read, save } = fixture;
      const original = await read();
      const input = await edit(fixture, "b");
      const text = mode === "invalid" ? "1.234" : "1.20";
      await input.fill(text);
      const result = dialog.locator(".studioEffortResult");
      assert.doesNotMatch(await result.innerText(), /超载/);
      const [project, other] = original.data.projects;
      const task = project.rootTasks[1];
      if (mode === "owner") task.owner = "p0";
      else if (mode === "days") task.days = 0.75;
      else Object.assign(other.rootTasks[0], { days: 0.65, rate: 0.65 });
      await save(original.data);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await btn("核对新版本").waitFor();
      assert.ok(await input.isHidden());
      await btn("核对新版本").click();
      await btn("重算并核对").click();
      const latest = await read();
      assert.equal(latest.revision, original.revision + 1);
      assert.deepEqual(latest.data, original.data);
      if (mode === "owner" || mode === "days") {
        const warning = await dialog.getByText(/未应用原工作量/).innerText();
        assert.match(warning, /任务b.*1\.20 人日/);
        assert.ok(await input.isHidden());
        assert.ok(await btn("预览更改").isDisabled());
        const fresh = await edit(fixture, "b");
        assert.equal(await fresh.inputValue(), String(task.days));
        return;
      }
      assert.equal(await input.inputValue(), text, "保留小数原文");
      if (mode === "invalid") {
        assert.ok(await btn("应用").isDisabled());
        await input.fill("1.20");
      }
      assert.match(await result.innerText(), /2027-01-11 超出 0\.15 人日/);
      await btn("应用").click();
      await btn("预览更改").click();
      assert.equal((await read()).revision, latest.revision);
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const saved = await read();
      assert.equal(saved.revision, latest.revision + 1);
      task.days = 1.2;
      assert.deepEqual(saved.data, original.data);
    },
  );
}
console.log(
  "沉浸排期右键改工作量、跨项目余量、撤销重做、暂存恢复、双阶段校验和冲突保护通过",
);
