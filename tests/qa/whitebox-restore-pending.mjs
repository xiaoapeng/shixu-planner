import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ page, seed, read, url, group }) => {
  const data = sample();
  await seed(data);
  const before = await read();
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha" }),
  );
  await page.locator(".top .user").click();
  const dialog = page.getByRole("dialog"),
    file = dialog.locator('input[accept=".json"]');
  const choose = (n) => {
    const data = sample();
    data.projects.length = n;
    data.projects[0].name = "备份" + n;
    return file.setInputFiles({
      name: "backup" + n + ".json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, data })),
    });
  };
  const submit = dialog.getByRole("button", { name: "确认覆盖", exact: true });
  const hold = Promise.withResolvers(),
    sent = Promise.withResolvers();
  let writes = 0;
  await page.route("**/api/plan", async (r) => {
    if (r.request().postDataJSON()?.op === "save") {
      writes++;
      sent.resolve();
      await hold.promise;
    }
    await r.continue();
  });
  await choose(3);
  const done = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/plan") &&
      r.request().postDataJSON()?.op === "save",
  );
  let misleading = false;
  try {
    await submit.click();
    await sent.promise;
    console.log("enabled", await file.isEnabled(), await submit.isEnabled());
    if ((await file.isEnabled()) && (await submit.isEnabled())) {
      await choose(1);
      await dialog.getByText(/将用 1 个项目/).waitFor();
      await submit.click();
      misleading = await dialog.getByText(/恢复失败/).isVisible();
      console.log("error", misleading, "writes", writes);
    }
  } finally {
    hold.resolve();
  }
  const res = await done;
  const out = await read();
  console.log(res.status(), out.revision, out.data.projects[0].name);
  assert.equal(out.revision, before.revision + 1);
  assert.equal(writes, 1);
  assert.equal(out.data.projects[0].name, "备份3");
  assert.ok(!misleading);
});
