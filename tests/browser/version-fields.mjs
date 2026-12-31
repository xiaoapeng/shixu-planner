import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

const reorder = (value) => Object.fromEntries(Object.entries(value).reverse());

await studio(
  (p) => {
    for (const task of p.rootTasks.slice(0, 2))
      task.delivery = {
        repair: 0.2,
        testDays: 2,
        unit: "work",
        strategy: "custom",
        profile: [0.12, 0.08],
      };
  },
  async ({ btn, dialog, page, read, save }) => {
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    const { data } = await read();
    data.projects[0].rootTasks[1].delivery.profile.reverse();
    await save(data);
    let legacy = false;
    // A legacy snapshot can store the same fields in a different order.
    await page.route("**/api/plan", async (route) => {
      const body = route.request().postDataJSON();
      if (body?.op !== "version" || body.revision !== 2)
        return route.continue();
      const response = await route.fetch();
      const json = await response.json();
      const old = json.data;
      old.people[0] = reorder(old.people[0]);
      const a = old.projects[0].rootTasks[0];
      a.delivery = reorder(a.delivery);
      legacy = true;
      await route.fulfill({ response, json });
    });
    await page.reload();
    await btn("排期工具", page).click();
    await btn("查看历史版本", page).click();
    const diff = page.locator(".versionDiff");
    await diff.waitFor();
    assert.ok(legacy);
    const text = await diff.innerText();
    assert.doesNotMatch(text, /任务a|成员与可用量/);
    assert.match(text, /1 项变化/);
    assert.match(text, /任务b/);
    assert.match(text, /修复曲线/);
    assert.deepEqual((await read()).data, data);
  },
);
