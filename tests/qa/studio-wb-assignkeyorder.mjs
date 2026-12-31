import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const canonical = process.env.STUDIO_DUAL_CANONICAL === "1";
const guard = process.env.STUDIO_DUAL_CHANGE === "1";
await studio(
  (p) => {
    p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    p.rootTasks[0].delivery = {
      repair: 0.2,
      testDays: 2,
      unit: "work",
      strategy: "custom",
      profile: [0.12, 0.08],
    };
  },
  async ({ page, btn, dialog, row, save, read, openStudio, rebase, order }) => {
    let changed = 0;
    await page.route("**/api/plan", async (route) => {
      const req = route.request();
      if (req.postDataJSON()?.op !== "read" || changed) return route.continue();
      const response = await route.fetch();
      const state = await response.json();
      if (
        state.revision === 2 &&
        state.data?.projects?.[0]?.rootTasks?.[0]?.delivery
      ) {
        const a = state.data.projects[0].rootTasks[0];
        const orig = a.delivery;
        if (!canonical)
          a.delivery = Object.fromEntries(Object.entries(orig).reverse());
        assert.deepEqual(a.delivery, orig);
        changed++;
      }
      return route.fulfill({ response, json: state });
    });
    await page.reload();
    await openStudio();
    await row("a").waitFor();
    assert.equal(changed, 1);
    await row("a").locator(".studioPick").click();
    await row("b")
      .locator(".studioPick")
      .click({ modifiers: ["Shift"] });
    await btn("分给林晓").click();
    await row("a").locator(".studioOwner").click();
    await btn("分给周宁").click();
    await row("c").locator(".studioRank").press("ArrowDown");
    const { data } = await read(),
      p = data.projects[0];
    p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
    p.studio.batches = [["a", "b"]];
    if (guard) p.rootTasks[0].delivery.profile.reverse();
    await save(data);
    await rebase();
    const alert = await dialog
      .locator(".studioPanel.rebase [role=alert]")
      .allInnerTexts();
    console.log({ canonical, guard, alert });
    assert.equal((await read()).revision, 3);
    assert.deepEqual((await read()).data, data);
    if (guard) {
      assert.match(alert.join(" "), /第 1 步未完成/);
      return;
    }
    assert.deepEqual(alert, []);
    assert.deepEqual(await order(), [..."abdc"]);
    await btn("撤销").click();
    assert.ok(await btn("预览更改").isDisabled());
    await btn("重做").click();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const final = await read();
    p.studio.order = [..."abdc"];
    assert.equal(final.revision, 4);
    assert.deepEqual(final.data, data);
  },
);
