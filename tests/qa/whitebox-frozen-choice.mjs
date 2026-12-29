import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const frozen of [false, true])
  await withGroup(async ({ page, group, url, read, seed }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    p.features = [];
    data.calendar = {};
    const job = {
      id: "a",
      name: "集成",
      days: 4,
      rate: 1,
      owner: "p0",
      start: "2027-01-04",
    };
    p.rootTasks = [job];
    await seed(data);
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
    );
    await page.locator('[data-tree-id="a"] .childName').click();
    const d = page.getByRole("dialog");
    await d.locator('input[maxlength="80"]').first().fill("修改标题");
    await d.getByRole("spinbutton", { name: "默认投入 / 日" }).fill("0.25");
    p.freezeUntil = frozen ? "2027-01-08" : "2027-01-02";
    job.rate = 0.5;
    await seed(data);
    await d.getByText(/已合并最新计划/).waitFor({ timeout: 18000 });
    const keep = d.getByRole("button", { name: /保留我的修改/ });
    const local = await keep.isVisible();
    assert.equal(local, !frozen);
    await (
      local ? keep : d.getByRole("button", { name: /采用最新值/ })
    ).click();
    page.on("dialog", async (v) => {
      console.log(v.message());
      await v.accept();
    });
    const save = d.getByRole("button", { name: "保存", exact: true });
    assert.ok(await save.isEnabled());
    const sent = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await save.click();
    const res = await sent;
    console.log(frozen, local, res.status(), (await res.json()).error);
    const out = (await read()).data.projects[0].rootTasks[0];
    assert.equal(out.rate, frozen ? 0.5 : 0.25);
    assert.equal(out.name, "修改标题");
  });
