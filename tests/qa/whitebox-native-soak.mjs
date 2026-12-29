import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ seed, page, read, url, group, server }) => {
  const data = sample();
  const p = data.projects[0];
  data.projects = [p];
  p.features = [];
  const count = Number(process.env.WB_ROUNDS || 24);
  p.rootTasks = Array.from({ length: count }, (_, i) => ({
    id: "c" + i,
    name: "原始" + i,
    rate: 1,
    owner: "p0",
    days: 3,
    start: "",
    description: "验证服务端回读以及草稿".repeat(20),
  }));
  await seed(data);
  let rev = (await read()).revision;
  let writes = 0,
    reads = 0,
    polls = 0,
    aborts = 0,
    armed = false,
    iteration = 0,
    release;
  server.prependListener("request", (req, res) => {
    const phase = req.headers["x-soak"];
    if (!phase) return;
    res.end = (payload) => {
      if (phase === "body") res.write(Buffer.from(payload).subarray(0, 167));
      res.on("close", () => {
        if (!res.writableEnded) aborts++;
      });
      return res;
    };
  });
  await page.route("**/api/plan", async (r) => {
    const req = r.request(),
      op = req.postDataJSON().op;
    let phase;
    if (op === "save" && armed) {
      writes++;
      phase = iteration % 2 ? "body" : "header";
    }
    if (op === "read" && armed && writes === 1 && !reads) {
      reads++;
      phase = (iteration >> 1) % 2 ? "body" : "header";
    }
    if (op === "poll" && armed && writes) {
      polls++;
      await release.promise;
    }
    if (phase)
      return r.continue({ headers: { ...req.headers(), "x-soak": phase } });
    await r.continue();
  });
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
  );
  const dlg = page.getByRole("dialog"),
    title = dlg.locator('input[maxlength="80"]').first(),
    save = dlg.getByRole("button", { name: "保存", exact: true });
  const cdp =
    page.context().browser().browserType().name() === "chromium"
      ? await page.context().newCDPSession(page)
      : null;
  for (; iteration < count; iteration++) {
    const i = iteration,
      t = performance.now(),
      w = [390, 680, 681, 830, 831, 1280, 320][i % 7];
    await page.setViewportSize({ width: w, height: 858 });
    const row = page.locator('[data-tree-id="c' + i + '"] .childName');
    await row.click();
    const old = await title.inputValue(),
      first = "提交" + i,
      choice = (i >> 2) % 3,
      remote = (i >> 2) % 6 >= 3,
      final = choice === 0 ? first : choice === 1 ? old : "后续" + i;
    await title.fill(first);
    armed = true;
    release = Promise.withResolvers();
    writes = reads = polls = aborts = 0;
    try {
      await save.click();
      await dlg.locator(".saveFailure").waitFor({ timeout: 40000 });
      assert.equal(writes, 1);
      assert.equal(reads, 1);
      for (let attempt = 0; aborts < 2 && attempt < 100; attempt++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(aborts, 2);
      rev++;
      if (choice !== 0) {
        await title.fill(final);
        await title.blur();
      }
      if (remote) {
        const changed = (await read()).data;
        changed.projects[0].name = "他端" + i;
        await seed(changed);
        rev++;
      }
    } finally {
      armed = false;
      release.resolve();
    }
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await row.filter({ hasText: first }).waitFor({ timeout: 20000 });
    if (choice === 0 && !remote) await dlg.waitFor({ state: "hidden" });
    else if (choice === 0) {
      if (await dlg.isVisible()) {
        await dlg.getByRole("button", { name: "取消", exact: true }).click();
        const discard = page
          .getByRole("alertdialog")
          .getByRole("button", { name: /放弃/ });
        if (await discard.count()) await discard.click();
        await dlg.waitFor({ state: "hidden" });
      }
    } else {
      assert.equal(await title.inputValue(), final);
      const keep = dlg.getByRole("button", { name: /保留我的修改/ }).first();
      if (await keep.count()) await keep.click();
      await save.click();
      await dlg.waitFor({ state: "hidden" });
      rev++;
    }
    const after = await read();
    assert.equal(after.revision, rev);
    assert.equal(after.data.projects[0].rootTasks[i].name, final);
    if (remote) assert.equal(after.data.projects[0].name, "他端" + i);
    let mem = null;
    if (cdp && i % 6 === 5) {
      await cdp.send("HeapProfiler.collectGarbage");
      mem = Math.round(
        (await cdp.send("Runtime.getHeapUsage")).usedSize / 1024,
      );
    }
    console.log(
      JSON.stringify({
        i,
        w,
        choice,
        remote,
        writes,
        reads,
        aborts,
        polls,
        mem,
        rev,
        ms: Math.round(performance.now() - t),
      }),
    );
  }
});
