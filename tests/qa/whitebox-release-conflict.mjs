import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const keep of [false, true])
  await withGroup(async ({ seed, page, read, group, url }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    p.features = [];
    const job = {
      id: "a",
      name: "集成",
      days: 7,
      rate: 1,
      owner: "p0",
      start: "2026-12-07",
      delivery: { strategy: "after", repair: 2, testDays: 5, unit: "work" },
    };
    p.rootTasks = [job];
    await seed(data);
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
    );
    await page.locator('[data-tree-id="a"] .childName').click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[maxlength="80"]').first().fill("本端标题");
    await dialog.getByLabel("总工作量（人日）").fill("8");
    job.delivery.actual = "2026-12-11";
    await seed(data);
    await dialog.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });
    const local = dialog.getByRole("button", { name: /保留我的修改/ });
    const latest = dialog.getByRole("button", { name: /采用最新值/ });
    const chooseKeep = keep && (await local.isVisible());
    assert.equal(await local.count(), 0);
    await (chooseKeep ? local : latest).click();
    const save = dialog.getByRole("button", { name: "保存", exact: true });
    assert.ok(await save.isEnabled());
    page.on("dialog", async (d) => {
      console.log(d.message());
      await d.accept();
    });
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await save.click();
    const res = await response;
    console.log(res.status(), (await res.json()).error);
    const out = (await read()).data.projects[0].rootTasks[0];
    console.log(out.name, out.days, out.delivery.actual);
    assert.deepEqual(
      [out.name, out.days, out.delivery.actual],
      ["本端标题", 7, "2026-12-11"],
    );
  });
