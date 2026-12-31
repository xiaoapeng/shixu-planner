import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

await studio(
  (p, data) => {
    const [a, b, c, d] = p.rootTasks;
    Object.assign(a, { owner: "p2", start: "2027-01-04" });
    Object.assign(b, { owner: "p0", start: "2027-01-08" });
    Object.assign(d, { owner: "p0", start: "2027-01-15", locked: true });
    p.features = [{ id: "parent", name: "交付准备", color: 0, tasks: [a, b] }];
    p.rootTasks = [c, d];
    data.projects.push({
      id: "second",
      name: "合作方",
      from: p.from,
      to: p.to,
      marks: [],
      phases: [],
      features: [],
      rootTasks: [
        {
          id: "other",
          name: "支援",
          owner: "p2",
          start: "2027-01-08",
          days: 0.5,
          rate: 0.5,
        },
      ],
    });
  },
  async ({ dialog, btn, row, page, read, save }) => {
    await btn("退出沉浸排期").click();
    const sheet = page.locator(".sheet");
    const name = (id) =>
      sheet.locator('[data-rel-row="' + id + '"] .childName');
    const bar = (id) => sheet.locator('.bar[data-read-task="' + id + '"]');
    const menu = page.getByRole("menu", { name: "时间轴操作" });
    const opt = (name) => menu.getByRole("menuitem", { name, exact: true });
    async function pop(el) {
      await el.click({ button: "right" });
      await menu.waitFor();
      const r = await menu.boundingBox(),
        { width, height } = page.viewportSize();
      assert.ok(
        r.y >= 0 &&
          r.x >= 0 &&
          r.x + r.width <= width &&
          r.y + r.height <= height,
      );
    }
    const esc = () => page.keyboard.press("Escape");
    const modal = page.locator("dialog[open]");
    await pop(name("b"));
    assert.match(await menu.innerText(), /任务b/);
    await page.keyboard.press("End");
    await page.keyboard.press("Home");
    assert.ok(
      await opt("特性详情").evaluate((el) => el === document.activeElement),
    );
    await esc();
    assert.ok(await name("b").evaluate((el) => el === document.activeElement));
    await pop(name("b"));
    await opt("在排期助手中打开").click();
    await row("b").locator(".studioName[aria-current=true]:focus").waitFor();
    assert.ok(await btn("预览更改").isDisabled());
    await btn("退出沉浸排期").click();
    await name("b").press("Shift+F10");
    await opt("依赖与里程碑").click();
    await modal.locator(".dependencyFields").waitFor();
    await esc();
    await modal.waitFor({ state: "hidden" });
    await pop(name("d"));
    assert.match(await menu.innerText(), /已锁定/);
    assert.equal(await opt("改工作量").count(), 0);
    assert.equal(await opt("改日期").count(), 0);
    assert.equal(await opt("换人").count(), 0);
    const other = await name("a").boundingBox();
    await page.mouse.click(other.x + 8, other.y + 8, { button: "right" });
    await menu.getByText("任务a", { exact: true }).waitFor();
    await esc();
    await pop(sheet.locator(".featureName").first());
    assert.equal(await opt("改工作量").count(), 0);
    await opt("收起").click();
    await name("a").waitFor({ state: "hidden" });
    await pop(sheet.locator(".featureName").first());
    await opt("依赖与里程碑").click();
    await modal
      .locator(".summaryDependencies[open] .dependencyFields")
      .waitFor();
    await esc();
    await pop(sheet.locator(".featureName").first());
    await opt("展开").click();
    await name("a").waitFor();
    await pop(sheet.locator(".unscheduled").first());
    await opt("安排日期").click();
    await modal.getByLabel("开始日期").waitFor();
    await esc();
    const b = await bar("b").boundingBox();
    const c = await name("c").boundingBox();
    await page.mouse.click(b.x + b.width / 2, c.y + c.height / 2, {
      button: "right",
    });
    assert.match(await menu.innerText(), /2027-01-08/);
    await opt("在这天新建任务").click();
    assert.equal(
      await modal.getByLabel(/开始日期（选填）/).inputValue(),
      "2027-01-08",
    );
    await esc();
    await page.locator(".compactButton").click();
    await pop(bar("b"));
    assert.match(await menu.innerText(), /任务b/);
    await opt("改日期").click();
    assert.equal(await modal.getByLabel("开始日期").inputValue(), "2027-01-08");
    await esc();
    await pop(bar("b"));
    await opt("换人").click();
    await row("b").locator(".studioName[aria-current=true]").waitFor();
    await btn("分给周宁").click();
    await row("b").locator(".studioOwner").getByText("周宁").waitFor();
    await btn("撤销").click();
    await btn("退出沉浸排期").click();
    await pop(bar("b"));
    await opt("连接后续任务").click();
    await dialog.getByText(/已选前置 · 任务b/).waitFor();
    await row("c").locator(".studioName").click();
    assert.equal((await read()).revision, 2);
    await btn("预览更改").click();
    await btn("确认保存").click();
    const impact = page.getByRole("dialog", { name: "核对依赖影响" });
    await impact.waitFor();
    assert.equal((await read()).revision, 2);
    await btn("保留风险并保存", impact).click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 3);
    assert.equal(latest.data.projects[0].rootTasks[0].predecessors[0].id, "b");
    await pop(bar("b"));
    latest.data.projects[0].name += "新";
    await save(latest.data);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await menu.waitFor({ state: "hidden" });
    await page.route("**/api/plan", async (route) => {
      const response = await route.fetch(),
        json = await response.json();
      if (json.me) {
        json.me.manager = false;
        json.me.projects = [];
      }
      await route.fulfill({ response, json });
    });
    await page.reload();
    await pop(bar("b"));
    assert.equal(await opt("改工作量").count(), 0);
    assert.equal(await opt("改日期").count(), 0);
    assert.equal(await opt("连接后续任务").count(), 0);
    await opt("特性详情").click();
    await modal.waitFor();
    assert.equal(
      await modal.getByRole("button", { name: "保存", exact: true }).count(),
      0,
    );
    assert.equal((await read()).revision, 4);
  },
);
console.log(
  "普通时间轴右键、日期、汇总、紧凑行、改派与连线、键盘返焦、版本和只读限制通过",
);

await studio(
  (p) => {
    const [a, b, c] = p.rootTasks;
    Object.assign(a, { name: "联调", owner: "p2", start: "2027-01-04" });
    Object.assign(b, { name: "联调", owner: "p2", start: "2027-01-05" });
    Object.assign(c, { owner: "p2", start: "2027-01-06" });
    p.studio = {
      order: [..."abcd"],
      batches: [["a", "b"]],
      fixed: [{ id: "c", from: "2027-01-06", to: "2027-01-06", rate: 1 }],
    };
    p.marks = [{ id: "m1", color: 0, name: "首轮验收", date: "2027-01-08" }];
  },
  async ({ dialog, page, btn, row, read }) => {
    await btn("退出沉浸排期").click();
    const sheet = page.locator(".sheet");
    const menu = page.getByRole("menu", { name: "时间轴操作" });
    const opt = (name) => menu.getByRole("menuitem", { name, exact: true });
    const task = (id) =>
      sheet.locator('[data-rel-row="' + id + '"] .childName');
    await task("b").press("Shift+F10");
    assert.match(await menu.innerText(), /联调 · 编号 b/);
    assert.match(await menu.innerText(), /整组换人\s*共 2 项/);
    await opt("整组换人").click();
    await row("b").locator(".studioName[aria-current=true]").waitFor();
    assert.match(
      await dialog.locator(".studioAssignSummary").innerText(),
      /2 项/,
    );
    await page.keyboard.press("Escape");
    await btn("退出沉浸排期").click();
    await task("c").click({ button: "right" });
    assert.equal(await opt("改日期").count(), 0);
    assert.equal(await opt("改工作量").count(), 0);
    await opt("编辑固定投入").click();
    await dialog.locator('input[value="2027-01-06"]').first().waitFor();
    await page.keyboard.press("Escape");
    await btn("退出沉浸排期").click();
    await sheet.locator("button.mark").click({ button: "right" });
    await opt("编辑里程碑").click();
    await page.locator('dialog[open] input[value="首轮验收"]').waitFor();
    await page.keyboard.press("Escape");
    assert.equal((await read()).revision, 2);
  },
);
console.log("同名编号、整组改派范围、固定投入及里程碑入口均通过");

await studio(
  (p) => {
    const [a, b, c, d] = p.rootTasks;
    Object.assign(a, { owner: "p2", start: "2027-01-04", rate: 0.5 });
    Object.assign(b, {
      owner: "p2",
      start: "2027-01-11",
      days: 1.2,
      delivery: {
        unit: "work",
        testDays: 2,
        strategy: "custom",
        repair: 0.2,
        profile: [0, 0.2],
      },
    });
    Object.assign(c, { mode: "event", days: 0, start: "2027-01-18" });
    p.studio = {
      order: [a.id, b.id, c.id, d.id],
      batches: [["a", "b"]],
      fixed: [],
    };
  },
  async ({ page, btn, read }) => {
    await btn("退出沉浸排期").click();
    const sheet = page.locator(".sheet");
    const menu = page.getByRole("menu", { name: "时间轴操作" });
    const change = menu.getByRole("menuitem", {
      name: "改工作量",
      exact: true,
    });
    const modal = page.locator("dialog[open]");
    const original = (await read()).data.projects[0];
    await sheet.locator('[data-rel-row="c"] .childName').press("Shift+F10");
    assert.equal(await change.count(), 0);
    await page.keyboard.press("Escape");
    await sheet.locator('[data-rel-row="d"] .childName').press("Shift+F10");
    await menu.waitFor();
    assert.equal(await change.count(), 1);
    await change.click();
    await modal.getByRole("spinbutton", { name: "工作量（人日）" }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".compactButton").click();
    for (const [id, value, amount] of [
      ["a", "1", "1.75"],
      ["b", "1.2", "2.25"],
    ]) {
      await sheet
        .locator('.bar[data-read-task="' + id + '"]')
        .click({ button: "right" });
      assert.ok((await change.innerText()).includes(value + " 人日"));
      await change.click();
      const input = modal.getByRole("spinbutton", {
        name: id === "a" ? "工作量（人日）" : "总工作量（人日）",
        exact: true,
      });
      await input.waitFor();
      assert.ok(
        await input.evaluate(
          (el) =>
            el === document.activeElement &&
            el.selectionStart === 0 &&
            el.selectionEnd === el.value.length,
        ),
      );
      if (id === "a") {
        await page.keyboard.type("1.752");
        await page.keyboard.press("Enter");
        assert.equal(await input.getAttribute("aria-invalid"), "true");
        assert.equal((await read()).revision, 2);
        await input.selectText();
      }
      await page.keyboard.type(amount);
      assert.equal(await input.inputValue(), amount);
      await page.keyboard.press("Enter");
      await modal.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, id === "a" ? 3 : 4);
      original.rootTasks.find((t) => t.id === id).days = +amount;
      assert.deepEqual(latest.data.projects[0], original);
    }
  },
);
console.log(
  "右键改工作量自动选中原值，单项、双阶段改量只影响目标，组内其他排期及修复预留保持不变",
);
