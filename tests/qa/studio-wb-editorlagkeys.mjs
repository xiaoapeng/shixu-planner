import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const canonical = process.env.STUDIO_DUAL_CANONICAL === "1";
const guard = process.env.STUDIO_DUAL_CHANGE === "1";
await studio(
  (p) => {
    p.studio = { order: [..."bacd"], batches: [], fixed: [] };
    p.rootTasks[0].predecessors = [{ id: "b", type: "SS", lag: 0 }];
  },
  async ({ page, save, read }) => {
    let changed = 0;
    await page.route("**/api/plan", async (route) => {
      const req = route.request();
      if (req.postDataJSON()?.op !== "read" || changed) return route.continue();
      const response = await route.fetch();
      const state = await response.json();
      if (
        state.revision === 2 &&
        state.data?.projects?.[0]?.rootTasks?.[0]?.predecessors[0]
      ) {
        const a = state.data.projects[0].rootTasks[0];
        const orig = a.predecessors[0];
        if (!canonical)
          a.predecessors[0] = Object.fromEntries(
            Object.entries(orig).reverse(),
          );
        assert.deepEqual(a.predecessors[0], orig);
        changed++;
      }
      return route.fulfill({ response, json: state });
    });
    await page.reload();
    await page.getByText("任务a", { exact: true }).first().waitFor();
    assert.equal(changed, 1);
    await page.getByText("任务a", { exact: true }).first().click();
    await page
      .getByRole("button", { name: "依赖", exact: true })
      .last()
      .click();
    const lagInput = page.getByLabel(/任务b.*间隔工作日/);
    await lagInput.fill("1");
    const { data } = await read();
    data.projects[0].name += "新";
    if (guard) data.projects[0].rootTasks[0].predecessors[0].lag = 2;
    await save(data);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page
      .getByText(/已合并最新计划/)
      .first()
      .waitFor();
    const conflict = await page.locator(".draftReview [role=alert]").count();
    console.log({ canonical, guard, conflict });
    assert.equal(conflict, Number(guard));
    assert.equal(await lagInput.inputValue(), "1");
    assert.equal((await read()).revision, 3);
  },
);
