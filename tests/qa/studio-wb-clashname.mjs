import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const literal of [false, true])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      data.people[2].name = data.people[0].name;
      data.people[1].name = literal ? "林晓 · p0" : "陈宇";
      p.rootTasks.length = 3;
      for (const t of p.rootTasks)
        Object.assign(t, {
          start: p.from,
          owner: "p0",
          days: 0.4,
          rate: 0.4,
          name: t.id === "c" ? (literal ? "验收 · a" : "测试") : "验收",
        });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: ["d", "e"].map((id) => ({
          ...p.rootTasks[0],
          id,
          name: id,
          owner: "p1",
          days: 0.6,
          rate: 0.6,
        })),
      });
    },
    async ({ page, btn, dialog, read }) => {
      await btn("退出沉浸排期").click();
      await dialog.waitFor({ state: "hidden" });
      const url = new URL(page.url());
      url.searchParams.set("view", "workload");
      await page.goto(url.href);
      await page.getByRole("button", { name: /全组冲突 2 人次/ }).click();
      const cards = page.locator("dialog[open] .conflictCard");
      await cards.first().waitFor();
      const heads = await cards
        .locator(".conflictHead strong:first-of-type")
        .allInnerTexts();
      const tasks = await cards
        .filter({ hasText: "验收" })
        .locator(".listRow > span:first-child")
        .allInnerTexts();
      console.log({ literal, heads, tasks });
      assert.equal(heads.length, 2);
      assert.equal(tasks.length, 3);
      if (new Set(heads).size !== 2 || new Set(tasks).size !== 3)
        failures.push(literal);
      assert.equal((await read()).revision, 2);
    },
  );
assert.deepEqual(failures, []);
