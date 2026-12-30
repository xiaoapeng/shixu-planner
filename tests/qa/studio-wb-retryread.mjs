import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const results = [];
for (const reload of [false, true])
  for (const offline of [false, true])
    await studio(
      () => {},
      async ({ row, dialog, page, btn, read, openStudio }) => {
        const initial = await read();
        let retry = false;
        const operations = [];
        await page.route("**/api/plan", async (route) => {
          const { op } = route.request().postDataJSON();
          if (retry) operations.push(op);
          if ((!retry && op === "save") || (retry && offline && op === "read"))
            return route.abort("failed");
          return route.continue();
        });
        await row("a").locator(".studioRank").press("ArrowDown");
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.locator(".studioPanelBody .studioWarn").waitFor();
        await page.keyboard.press("Escape");
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        if (reload) await page.reload();
        await openStudio();
        await row("a").waitFor();
        assert.match(await dialog.innerText(), /保存待核对/);
        await btn("预览更改").click();
        retry = true;
        await btn("确认保存").click();
        await page
          .locator('.studioShell[aria-busy="true"]')
          .waitFor({ state: "hidden" });
        const latest = await read();
        const delta = latest.revision - initial.revision;
        console.log({ reload, offline, operations, delta });
        results.push({ offline, operations, delta });
      },
    );
for (const { offline, operations, delta } of results) {
  assert.deepEqual(
    operations.filter((o) => o === "read" || o === "save"),
    offline ? ["read"] : ["read", "save"],
  );
  assert.equal(delta, offline ? 0 : 1);
}
