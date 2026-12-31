import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.rootTasks = p.rootTasks.slice(0, 2);
    p.rootTasks.forEach((t, i) =>
      Object.assign(t, {
        name: "开发",
        owner: "p1",
        start: i ? "2027-01-11" : "2027-01-04",
      }),
    );
  },
  async ({ btn, page, read, dialog }) => {
    const original = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="a"] .childName').click();
    const editor = page.locator("dialog[open]");
    await editor.getByLabel("工作量（人日）").fill("1.35");
    await btn("依赖", editor).click();
    await editor.getByLabel("锁定排期", { exact: true }).check();
    const prompts = [];
    page.on("dialog", async (d) => {
      prompts.push(d.message());
      console.log(d.message());
      if (prompts.length === 1) await d.dismiss();
      else await d.accept();
    });
    let pending;
    await page.route("**/api/plan", (route) => {
      const r = route.request();
      if (!pending && r.postDataJSON()?.op === "save") {
        pending = { url: r.url(), data: r.postDataJSON() };
        return route.abort("failed");
      }
      return route.continue();
    });
    const save = btn("保存", editor);
    await save.click();
    assert.equal(prompts.length, 1);
    assert.equal(pending, undefined);
    assert.deepEqual(await read(), original);
    await save.click();
    await page.waitForFunction(() =>
      document.querySelector(
        "dialog[open] footer button.primary:not(:disabled)",
      ),
    );
    assert.ok(pending);
    assert.equal(prompts.length, 2);
    assert.deepEqual(await read(), original);
    const r = await page.request.post(pending.url, {
      data: pending.data,
      headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
    });
    assert.equal(r.status(), 200);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await editor.waitFor({ state: "hidden", timeout: 9000 });
    const v3 = await read();
    assert.equal(v3.revision, 3);
    assert.equal(v3.data.projects[0].rootTasks[0].days, 1.35);
    assert.equal(v3.data.projects[0].rootTasks[0].locked, true);
    assert.equal(await btn("撤销", page).count(), 0);
    await page.keyboard.press("Control+z");
    await page.locator('[data-tree-id="a"] .childName').click();
    assert.ok(await editor.getByLabel("工作量（人日）").isDisabled());
    assert.deepEqual(await read(), v3);
  },
  "2027-01-01",
);
