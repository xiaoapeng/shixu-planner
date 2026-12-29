import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
const rates = (process.env.WB_UPLOAD || "6").split(" ").map(Number);
for (let i = 0; i < rates.length * 2; i++)
  await withGroup(async ({ page, group, url, seed, read }) => {
    const data = sample();
    const p = data.projects[0];
    data.projects = [p];
    p.features = [];
    const size = i % 2 ? 24 : 23,
      rate = rates[Math.floor(i / 2)];
    p.rootTasks = Array.from({ length: size }, (_, n) => ({
      id: "t" + n,
      name: "核对" + n,
      start: "2027-01-12",
      days: 1,
      rate: 1,
      owner: "p0",
      description: "项目资料".repeat(440) + n,
    }));
    await seed(data);
    const rev = (await read()).revision;
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
    );
    await page.locator('[data-tree-id="t0"] .childName').click();
    const dlg = page.getByRole("dialog");
    const title = dlg.locator('input[maxlength="80"]').first();
    const name = "改名" + i + "星🌟";
    await title.fill(name);
    const session = await page.context().newCDPSession(page);
    await session.send("Network.enable");
    const set = (up, down) =>
      session.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 75,
        uploadThroughput: up,
        downloadThroughput: down,
      });
    await set(rate * 1024, -1);
    let transport;
    let writes = 0,
      bytes = 0,
      reads = 0,
      failed = 0;
    const started = Date.now();
    const op = (r) => r.url().endsWith("/api/plan") && r.postDataJSON()?.op;
    page.on("request", (r) => {
      if (op(r) === "save") {
        transport = r.resourceType();
        writes++;
        bytes = Buffer.byteLength(r.postData());
      }
      if (op(r) === "read") reads++;
    });
    page.on("requestfailed", (r) => {
      if (op(r) === "save") failed++;
    });
    const save = dlg.getByRole("button", { name: "保存", exact: true });
    await save.click();
    await page.waitForFunction(
      () =>
        !document.querySelector("dialog[open]") ||
        document.querySelector(".saveFailure"),
      null,
      { timeout: 210000 },
    );
    const elapsed = Date.now() - started;
    const state = await read();
    const pending = await dlg.isVisible();
    console.log(
      JSON.stringify({
        i,
        size,
        rate,
        transport,
        bytes,
        elapsed,
        writes,
        reads,
        failed,
        pending,
        delta: state.revision - rev,
      }),
    );
    await set(-1, -1);
    if (pending) {
      assert.equal(await title.inputValue(), name);
      if (state.revision === rev) await save.click();
      await dlg.waitFor({ state: "hidden", timeout: 20000 });
    }
    const final = await read();
    assert.equal(final.revision, rev + 1);
    assert.equal(final.data.projects[0].rootTasks[0].name, name);
    if (pending || writes !== 1 || failed || reads) process.exitCode = 1;
  });
