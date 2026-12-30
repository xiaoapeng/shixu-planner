import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const name of [
  "未指派",
  "待分配",
  "未分配",
  "无负责人",
  "原成员",
  "已移除成员",
  "待分配 · 研发",
])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      data.people[2].name = name;
      p.rootTasks.length = 2;
      for (const t of p.rootTasks)
        Object.assign(t, { days: 0.4, rate: 0.4, start: p.from });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[0], id: "ext", owner: "p2", days: 0.6, rate: 0.6 },
        ],
      });
    },
    async ({ page, btn, dialog, row, read }) => {
      await row("a").locator(".studioPick").click();
      const pick = dialog.getByRole("button", {
        name: new RegExp("^分给" + name),
      });
      await pick.getByText("保留原排期").waitFor();
      assert.match(await pick.innerText(), /余 0.4 人日/);
      await pick.click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      const latest = await read();
      assert.deepEqual(
        latest.data.projects[0].rootTasks.map((t) => t.owner),
        ["p2", ""],
      );
      await btn("项目人力", page).click();
      await btn("人力总览", page).click();
      const members = page.locator(
        ".resourceReport tbody tr td:first-child .flex",
      );
      const overview = await members.allInnerTexts();
      await btn("月度波形", page).click();
      await btn("按成员", page).click();
      const labels = await page
        .locator(".waveDetails > div > span")
        .allInnerTexts();
      console.log({ name, overview, labels });
      assert.equal(labels.length, 2);
      if (
        !overview.some((t) => t.includes("p2")) ||
        new Set(labels).size !== 2 ||
        !labels.some((l) => l.includes("p2"))
      )
        failures.push(name);
    },
  );
assert.deepEqual(failures, []);
