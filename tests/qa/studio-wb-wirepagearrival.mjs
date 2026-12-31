import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = 41;
const id = (i) => (i ? "src" + String(i).padStart(3, "0") : "a");
await studio(
  (p) => {
    p.name = "项目";
    const base = p.rootTasks[0];
    const sources = Array.from({ length: total }, (_, i) => ({
      ...base,
      id: id(i),
      name:
        i < 2
          ? "开发"
          : i === 2
            ? "「项目 / 联调→验收」"
            : i === total - 1
              ? "联调→验收"
              : "接口" + i,
      start: "2027-01-04",
      rate: 0.01,
      days: 0.01,
      owner: "p1",
    }));
    p.rootTasks = [
      ...sources,
      {
        ...base,
        id: "last",
        name: "上线",
        owner: "p2",
        start: "2027-01-06",
        predecessors: sources.map((t) => ({ id: t.id, type: "FS", lag: 0 })),
      },
    ];
  },
  async ({ btn, dialog, read, page, openStudio, save }) => {
    const original = await read();
    page.setDefaultTimeout(6500);
    const inPanel = process.env.STUDIO_PAGE_IN_PANEL === "1";
    const conflict = process.env.STUDIO_PAGE_CONFLICT === "1";
    const skipped = process.env.STUDIO_PAGE_SKIP === "1";
    let pending, unblock;
    const gate = new Promise((r) => (unblock = r));
    let hold = false;
    await page.route("**/api/plan", async (route) => {
      const req = route.request();
      if (hold && req.postDataJSON().op === "poll") await gate;
      if (!pending && req.postDataJSON().op === "save") {
        pending = { url: req.url(), data: req.postDataJSON() };
        return route.abort("failed");
      }
      return route.continue();
    });
    const pairs = dialog.locator(".studioPair"),
      search = dialog.getByLabel("搜索依赖", { exact: true });
    const remove = async () => await btn("解除依赖", pairs.first()).click();
    await btn("依赖 41").click();
    await search.fill("src040");
    assert.equal(await pairs.count(), 1);
    await remove();
    await btn("依赖 40").waitFor();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.locator("[data-save-pending=true]").waitFor();
    await page.keyboard.press("Escape");
    await btn("撤销").click();
    if (process.env.STUDIO_PAGE_REOPEN === "1") {
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
    }
    await btn("依赖 41").click();
    await search.fill("src039");
    assert.equal(await pairs.count(), 1);
    const title = await pairs.first().locator("b").innerText();
    if (!inPanel) {
      await remove();
      await btn("依赖 40").waitFor();
    }
    // Deliver V3 before V4, or withhold polling until both writes have finished.
    hold = skipped;
    const res = await page.request.post(pending.url, {
      headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
      data: pending.data,
    });
    assert.equal(res.status(), 200);
    const { revision, data } = await read();
    assert.equal(revision, 3);
    const deps = data.projects[0].rootTasks.at(-1).predecessors;
    assert.deepEqual(
      deps,
      original.data.projects[0].rootTasks.at(-1).predecessors.slice(0, 40),
    );
    deps.at(conflict ? -1 : -2).lag = 1;
    if (!skipped) {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await dialog
        .locator(".studioFlash")
        .filter({ hasText: /上次提交已保存/ })
        .waitFor();
    }
    await save(data);
    hold = false;
    unblock();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    if (skipped) {
      await dialog
        .locator(".studioFlash")
        .filter({ hasText: /计划或日期已更新/ })
        .waitFor();
    } else {
      await dialog.locator(".studioFlash").filter({ hasText: /V4/ }).waitFor();
      assert.match(await dialog.locator(".studioFlash").innerText(), /V3.*V4/);
    }
    if (inPanel) {
      assert.equal(await search.inputValue(), "src039");
      assert.equal(await pairs.first().locator("b").innerText(), title);
      assert.ok(await btn("解除依赖", pairs.first()).isDisabled());
      await search.press("Escape");
      assert.equal(await pairs.count(), 40);
      await search.press("Escape");
      await search.waitFor({ state: "hidden" });
    }
    await btn("核对新版本").click();
    await btn("重算并核对").click();
    if (skipped)
      assert.equal(await dialog.locator(".studioPanel.receipt").count(), 0);
    else {
      assert.deepEqual(
        await dialog.locator(".studioPanel.receipt li").allInnerTexts(),
        ["第 1 步 · 解除依赖 · 「联调→验收」 → 上线"],
      );
      await btn("按 V4 重算后续草稿").click();
    }
    console.log(
      (await dialog.innerText())
        .split("\n")
        .filter((t) => /重算|步骤|第 .*步|V[34]/.test(t)),
    );
    assert.equal((await read()).revision, 4);
    if (inPanel) {
      assert.ok(await btn("预览更改").isDisabled());
      assert.deepEqual((await read()).data, data);
      return;
    }
    if (conflict) {
      assert.match(await dialog.innerText(), /第 .*步未完成/);
      assert.deepEqual((await read()).data, data);
      return;
    }
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 5);
    deps.pop();
    assert.deepEqual(latest.data, data);
  },
);
