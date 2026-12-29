import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const mode of process.env.WB_STALL ? ["stall"] : ["write", "switch"])
  await withGroup(async ({ page, api, seed, url, group }) => {
    const switchGroup = mode === "switch";
    await seed(sample());
    const next = switchGroup
      ? (await api("create", { name: "另一测试组" })).id
      : group;
    const d = sample();
    const save = async () =>
      api("save", {
        group: next,
        revision: (await api("read", { group: next })).revision,
        data: d,
        action: "同步验证",
        dualDelivery: true,
        resources: true,
        dependencyTree: true,
        featureTree: true,
        planning: true,
        phaseDependencies: true,
        phaseDeadlines: true,
      });
    if (switchGroup) await save();
    const hold = Promise.withResolvers();
    let waiting = false,
      checks = 0;
    await page.route("**/api/plan", async (route) => {
      const b = route.request().postDataJSON();
      if (b.op === "poll" && b.group === group && !waiting) {
        waiting = true;
        const r = await route.fetch();
        await hold.promise;
        return route.fulfill({ response: r }).catch(() => {});
      }
      if (b.op === "poll" && b.group === next) checks++;
      return route.continue();
    });
    const started = page.waitForRequest(
      (req) =>
        req.url().endsWith("/api/plan") && req.postDataJSON()?.op === "poll",
    );
    const row = page.locator('[data-tree-id="at0"] .childName');
    let fresh = false;
    try {
      await page.goto(
        url + "/?" + new URLSearchParams({ group, project: "alpha" }),
      );
      await started;
      if (switchGroup) {
        await page.locator(".top .team").click();
        await page
          .locator("dialog .listRow")
          .filter({ hasText: "另一测试组" })
          .click();
        await page.waitForURL((u) => u.searchParams.get("group") === next);
      }
      await page.getByRole("button", { name: "特性树", exact: true }).click();
      await row.waitFor();
      if (mode === "write") {
        await row.click();
        const dlg = page.getByRole("dialog");
        await dlg.locator('input[maxlength="80"]').first().fill("本地改名");
        await dlg.getByRole("button", { name: "保存", exact: true }).click();
        await dlg.waitFor({ state: "hidden" });
      }
      d.projects[0].features[0].tasks[0].name = "远端更新";
      await save();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await row
        .filter({ hasText: "远端更新" })
        .waitFor({ timeout: mode === "stall" ? 35000 : 4500 })
        .then(() => (fresh = true))
        .catch(() => {});
      console.log({
        mode,
        waiting,
        checks,
        fresh,
        title: await row.innerText(),
      });
    } finally {
      hold.resolve();
    }
    await row.filter({ hasText: "远端更新" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("group"), next);
    assert.ok(waiting);
    if (!fresh) process.exitCode = 1;
  });
