import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
// Each round waits for a real foreground poll after silently dropping push events.
const count = Number(process.env.WB_ROUNDS || 8);
await withGroup(async ({ seed, page, group, read, url }) => {
  const data = sample();
  const p = data.projects[0];
  data.projects = [p];
  p.features = [];
  p.rootTasks = Array.from({ length: count }, (_, n) => ({
    id: "r" + n,
    name: "原始" + n,
    start: "",
    days: 4,
    rate: 1,
    owner: "p0",
  }));
  await seed(data);
  let rev = (await read()).revision;
  await page.addInitScript(() => {
    window.drop = 0;
    const Native = window.EventSource;
    window.EventSource = class extends Native {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", (e) => {
          e.stopImmediatePropagation();
          window.drop++;
        });
      }
    };
  });
  let block = false,
    resumePoll,
    packets = [],
    polls = 0,
    reads = 0,
    i = 0;
  await page.route("**/api/plan", async (route) => {
    const req = route.request().postDataJSON();
    if (req.op === "poll") {
      polls++;
      if (resumePoll) await resumePoll.promise;
    }
    if (block && req.op === "read" && ++reads % 2 && i % 2 === 1)
      return route.abort();
    if (block && req.op === "save") {
      packets.push(req);
      return route.abort();
    }
    await route.continue();
  });
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
  );
  const dlg = page.getByRole("dialog"),
    title = dlg.locator('input[maxlength="80"]').first(),
    save = dlg.getByRole("button", { name: "保存", exact: true }),
    owner = dlg.locator("select:has(option[value=p0])").first(),
    days = dlg.getByLabel("工作量（人日）", { exact: true });

  for (; i < count; i++) {
    const started = performance.now(),
      w = [1280, 320, 390, 680, 681, 830, 831][i % 7];
    const row = page.locator('[data-tree-id="r' + i + '"] .childName');
    await page.setViewportSize({ width: w, height: 850 });
    await row.click();
    const original = await title.inputValue();
    const n = 2 + (Math.floor(i / 2) % 4),
      k = (Math.floor(i / 8) + Math.floor(i / 2)) % n,
      keep = i % 2 === 0;
    packets = [];
    block = true;
    reads = 0;
    for (let j = 0; j < n; j++) {
      const end = j === n - 1;
      await title.fill(end ? original : "任务" + i + "草稿" + j);
      await days.fill(end ? "4" : String(5 + j));
      await days.blur();
      await owner.selectOption(end ? "p0" : "p" + (1 + (j % 2)));
      // A poll can begin immediately upon failure, before the UI settles.
      if (end) resumePoll = Promise.withResolvers();
      await save.click();
      await dlg.locator(".saveFailure").waitFor();
      await page.waitForFunction(
        () => !document.querySelector("dialog form[inert]"),
      );
      assert.equal(packets.length, j + 1);
    }
    // This case skips V+1. WebKit can start a poll between the two writes,
    // confirming our own first save and legitimately avoiding the conflict.
    block = false;
    const post = async (packet) =>
      (
        await page.request.post(url + "/api/plan", {
          headers: { origin: url, "x-shixu": "1" },
          data: packet,
        })
      ).status();
    const changed = page.waitForResponse(
      async (res) =>
        res.url().endsWith("/api/plan") &&
        res.request().postDataJSON()?.op === "poll" &&
        (await res.json()).revision === rev + 2,
      { timeout: 35000 },
    );
    try {
      assert.equal(await post(packets[k]), 200);
      const newer = (await read()).data;
      newer.projects[0].name = "他端" + i;
      newer.projects[0].rootTasks[i].description = "保留远端说明" + i;
      await seed(newer);
    } finally {
      resumePoll.resolve();
      resumePoll = undefined;
    }
    await changed;
    rev += 2;
    await dlg.getByText(/已合并最新计划/).waitFor();
    assert.equal(await title.inputValue(), original);
    assert.equal(await days.inputValue(), "4");
    assert.equal(await owner.inputValue(), "p0");
    const choose = dlg.getByRole("button", {
      name: keep ? /保留我的修改/ : /采用最新值/,
    });
    const conflicts = await choose.count();
    if (k !== n - 1) assert.ok(conflicts >= 2, "missing review");
    for (let j = 0; j < conflicts; j++) await choose.first().click();
    const local = keep || k === n - 1;
    assert.equal(
      await title.inputValue(),
      local ? original : "任务" + i + "草稿" + k,
    );
    assert.equal(await owner.inputValue(), local ? "p0" : "p" + (1 + (k % 2)));
    assert.equal(await days.inputValue(), String(local ? 4 : 5 + k));
    if (k !== n - 1 && keep) {
      await save.click();
      rev++;
    } else {
      await dlg.getByRole("button", { name: "取消", exact: true }).click();
    }
    await dlg.waitFor({ state: "hidden" });
    const out = await read(),
      task = out.data.projects[0].rootTasks[i];
    assert.equal(out.revision, rev);
    assert.equal(out.data.projects[0].name, "他端" + i);
    assert.equal(task.name, local ? original : "任务" + i + "草稿" + k);
    assert.equal(task.owner, local ? "p0" : "p" + (1 + (k % 2)));
    assert.equal(task.days, local ? 4 : 5 + k);
    assert.equal(task.description, "保留远端说明" + i);
    console.log(
      JSON.stringify({
        i,
        w,
        n,
        k,
        keep,
        conflicts,
        rev,
        polls,
        ms: Math.round(performance.now() - started),
        drop: await page.evaluate(() => window.drop),
      }),
    );
  }
});
