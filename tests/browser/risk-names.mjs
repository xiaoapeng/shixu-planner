import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

for (const width of [1280, 390]) {
  await studio(
    (p) => {
      p.name = "项目";
      const [a, b, c, d] = p.rootTasks;
      a.name = "开发";
      b.name = "开发 · 未指派";
      c.name = "测试";
      d.name = "测试";
      for (const task of [b, c, d])
        Object.assign(task, {
          owner: "p1",
          days: 0.25,
          rate: 0.25,
          start: "2027-01-04",
        });
      p.rootTasks.push({ ...d, id: "e", name: "项目 / 测试 · 编号 c" });
    },
    async ({ btn, page, read }) => {
      await btn("退出沉浸排期").click();
      await page.setViewportSize({ width, height: 844 });
      await page.locator('button[aria-label="排期工具"]:visible').click();
      const select = page.getByLabel("待安排任务", { exact: true });
      const options = await select.locator("option").allTextContents();
      assert.equal(new Set(options).size, 5);
      assert.equal(options[0], "开发 · 未指派");
      assert.equal(options[1], "「开发 · 未指派」 · 陈宇");
      assert.equal(options[2], "测试 · 编号 c · 陈宇");
      assert.equal(options[4], "「项目 / 测试 · 编号 c」 · 编号 e · 陈宇");
      await btn("查看风险", page).click();
      const modal = page.getByRole("dialog", { name: "交付风险" });
      const links = modal.locator(".riskHeading button");
      assert.equal(new Set(await links.allInnerTexts()).size, 5);
      await modal.locator(".riskOptions select").selectOption("e");
      assert.equal(
        await links.innerText(),
        "「项目 / 测试 · 编号 c」 · 编号 e",
      );
      assert.match(await modal.locator(".riskOverview").innerText(), /编号 e/);
      const before = await read();
      await links.click();
      const editor = page.locator("dialog[open]");
      await btn("投入排期", editor).click();
      await editor.getByLabel("开始日期（选填）").fill("2027-01-05");
      await btn("保存", editor).click();
      await editor.waitFor({ state: "hidden" });
      const after = await read();
      assert.equal(after.revision, before.revision + 1);
      before.data.projects[0].rootTasks.find((t) => t.id === "e").start =
        "2027-01-05";
      assert.deepEqual(after.data, before.data);
    },
  );
}

const missing = [];
for (const width of [1280, 390]) {
  await studio(
    (p) => {
      p.rootTasks = p.rootTasks.slice(0, 2);
      p.marks = p.rootTasks.map(({ id }, color) => ({
        id: "m" + id,
        name: "上线",
        date: "2027-01-05",
        color,
      }));
      for (const task of p.rootTasks)
        Object.assign(task, {
          name: width === 390 && task.id === "b" ? "开\u200b发" : "开发",
          owner: "p1",
          start: "2027-01-04",
          rate: 0.5,
          milestoneId: "m" + task.id,
        });
    },
    async ({ btn, page, read }) => {
      await btn("退出沉浸排期").click();
      await page.setViewportSize({ width, height: 844 });
      await page.locator('button[aria-label="排期工具"]:visible').click();
      const singles = page.getByLabel("待安排任务", { exact: true });
      function check(label, id, text) {
        const suffix = new RegExp(`编号\\s*${id}\\b|（${id}）`);
        if (!suffix.test(text)) missing.push({ width, label, id, text });
      }
      async function checkOptions(select, label) {
        for (const id of ["a", "b"])
          check(
            label,
            id,
            await select.locator(`option[value="${id}"]`).textContent(),
          );
      }
      await checkOptions(singles, "单项排期");
      await btn("查看风险", page).click();
      const modal = page.getByRole("dialog", { name: "交付风险" });
      const scope = modal.locator(".riskOptions select");
      await checkOptions(scope, "联动范围");
      const rows = modal.locator(".riskHeading button");
      assert.equal(await rows.count(), 2);
      for (const id of ["a", "b"]) {
        check("全部风险", id, (await rows.allInnerTexts()).join("\n"));
      }
      for (const id of ["a", "b"]) {
        await scope.selectOption(id);
        check("单项风险", id, await rows.innerText());
        check(
          "关键路径",
          id,
          await modal
            .locator(".riskOverview p")
            .filter({ hasText: "关键路径" })
            .innerText(),
        );
        await modal.locator('input[type="number"]').fill("1");
        for (const area of [".riskOverview", ".riskRow"]) {
          const warning = await modal
            .locator(area + " p")
            .filter({ hasText: "上线" })
            .innerText();
          assert.ok(warning.includes("2027-01-05"));
          check("里程碑 " + area, "m" + id, warning);
        }
      }
      const before = await read();
      assert.equal(before.revision, 2);
      await btn("确认顺延 1 项", modal).click();
      await modal.waitFor({ state: "hidden" });
      const after = await read();
      assert.equal(after.revision, before.revision + 1);
      before.data.projects[0].rootTasks.find((task) => task.id === "b").start =
        "2027-01-05";
      assert.deepEqual(after.data, before.data);
    },
  );
}
assert.deepEqual(missing, []);
console.log(
  "桌面及窄屏的同名选项、风险行和关键路径可按编号区分，顺延仅更新所选项",
);

await studio(
  (p) => {
    for (const [i, task] of p.rootTasks.entries()) {
      task.name = i < 2 ? "开发" : "验收";
      task.owner = i % 2 ? "p1" : "p2";
      task.start = i < 2 ? "2027-01-04" : "2027-01-05";
      if (i >= 2) task.predecessors = [{ id: p.rootTasks[i - 2].id, lag: 0 }];
    }
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await page.locator('button[aria-label="排期工具"]:visible').click();
    await btn("查看风险", page).click();
    const modal = page.getByRole("dialog", { name: "交付风险" });
    await modal.locator(".riskOptions select").selectOption("b");
    await modal.locator('input[type="number"]').fill("1");
    const downstream = modal
      .locator(".riskRow")
      .filter({ has: page.locator(".riskLinks") });
    const peek = downstream.locator(".peekLink");
    assert.match(await peek.getAttribute("aria-label"), /开发 · 编号 b/);
    const edit = downstream.locator(".editRule");
    assert.match(
      await edit.getAttribute("aria-label"),
      /验收 · 编号 d.*开发 · 编号 b/,
    );
    assert.match(
      await downstream.locator("p").filter({ hasText: "不能早于" }).innerText(),
      /开发 · 编号 b/,
    );
    assert.equal((await read()).revision, 2);
  },
);
