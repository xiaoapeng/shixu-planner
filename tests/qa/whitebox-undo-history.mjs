import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of ["undo", "redo"])
  await withGroup(async ({ page, seed, read, url, group }) => {
    await seed(sample());
    const before = await read();
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "tree" }),
    );
    const row = page.locator('[data-tree-id="at0"] .childName');
    await row.click();
    const dlg = page.getByRole("dialog");
    await dlg.locator('input[maxlength="80"]').first().fill("改名后撤销");
    const gate = Promise.withResolvers(),
      pending = Promise.withResolvers();
    async function history() {
      await pending.promise;
      try {
        await page
          .locator(".toast")
          .filter({ hasText: /无法确认/ })
          .waitFor();
        await btn("变更记录").click();
        await page.getByRole("dialog", { name: "变更记录" }).waitFor();
        await page.keyboard.press("Escape");
        await dlg.waitFor({ state: "hidden" });
      } finally {
        gate.resolve();
      }
    }
    let count = 0;
    const target = mode === "undo" ? 2 : mode === "redo" ? 3 : 1;
    let saved = false,
      blocked = false;
    await page.route("**/api/plan", async (route) => {
      const op = route.request().postDataJSON()?.op;
      if (mode !== "normal" && op === "save" && ++count === target) {
        saved = true;
        const r = await route.fetch();
        assert.equal(r.status(), 200);
        return route.abort("failed");
      }
      if (mode !== "response" && saved && !blocked && op === "read") {
        blocked = true;
        pending.resolve();
        return route.abort("failed");
      }
      if (saved && op === "poll") await gate.promise;
      return route.continue();
    });
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn("保存").click();
    await dlg.waitFor({ state: "hidden", timeout: 18000 });
    await row.filter({ hasText: "改名后撤销" }).waitFor();
    const committed = await read();
    assert.equal(committed.revision, before.revision + 1);
    assert.equal(blocked, false);
    const undo = await btn("撤销").isVisible();
    console.log({
      mode,
      blocked,
      undo,
      notice: await page.locator(".toast").allTextContents(),
    });

    await page.keyboard.press("Control+z");
    if (mode === "undo") await history();
    await row
      .filter({ hasText: before.data.projects[0].features[0].tasks[0].name })
      .waitFor({ timeout: 18000 });
    if (!(await btn("重做").count())) {
      console.log(
        mode,
        "缺少重做",
        await page.locator(".toast").allTextContents(),
      );
      process.exitCode = 1;
      return;
    }
    console.log(mode, "快捷键后版本", (await read()).revision);
    const restored = await read();
    assert.equal(restored.revision, before.revision + 2);
    assert.deepEqual(restored.data, before.data);
    assert.ok(undo);
    await btn("重做").click();
    if (mode === "redo") await history();
    await row.filter({ hasText: "改名后撤销" }).waitFor({ timeout: 18000 });
    if (!(await btn("撤销").count())) {
      console.log(
        mode,
        "缺少撤销",
        await page.locator(".toast").allTextContents(),
      );
      process.exitCode = 1;
    }
    const repeated = await read();
    assert.equal(repeated.revision, before.revision + 3);
    assert.deepEqual(repeated.data, committed.data);
  });
