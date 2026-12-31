import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p, data) => {
    p.rootTasks = p.rootTasks.slice(0, 2);
    const [a, b] = p.rootTasks;
    a.start = "2027-01-05";
    b.start = "2027-01-06";
    a.predecessors = [];
    for (const suffix of ["q", "r"]) {
      const ids = ["x", "u", "z", "w", "y"].map((k) => k + suffix);
      const [x, u, z, w, y] = ids;
      const q = {
        ...p,
        id: suffix,
        name: "后端项目",
        rootTasks: ids.map((id, i) => ({
          id,
          name: "开发",
          owner: "p2",
          days: 0.5,
          rate: 0.5,
          start: "2027-01-0" + [7, 7, 8, 8, 4][i],
        })),
        studio: { order: ids, batches: [[x, u, z, w]], fixed: [] },
      };
      a.predecessors.push({ id: y, lag: 0 });
      q.rootTasks[0].predecessors = [{ id: "b", lag: 0 }];
      q.rootTasks[1].predecessors = [{ id: "b", lag: 0 }];
      data.projects.push(q);
    }
  },
  async ({ row, dialog, btn, read, page }) => {
    const before = await read();
    await btn("连依赖").click();
    for (const id of ["a", "b"]) await row(id).locator(".studioName").click();
    await btn("预览更改").click();
    const warnings = dialog
      .locator(".studioPanelBody .studioWarn")
      .filter({ hasText: "跨项目依赖" });
    const info = await warnings.allInnerTexts();
    const body = await dialog.locator(".studioPanelBody").innerText();
    assert.match(body, /另影响 2 个项目，其中 2 个批次的成员有变化/);
    assert.deepEqual(await read(), before);
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const result = await read();
    assert.equal(result.revision, 3);
    for (const p of result.data.projects.slice(1)) {
      console.log(p.id, p.studio);
      assert.deepEqual(p.studio.batches, [
        ["z" + p.id, "w" + p.id],
        ["x" + p.id, "u" + p.id],
      ]);
      assert.deepEqual(
        p.rootTasks,
        before.data.projects.find((q) => q.id === p.id).rootTasks,
      );
    }
    assert.equal(info.length, 2);
    for (const t of info)
      assert.match(t, /拆成 2 批[\s\S]*第 1 组[\s\S]*第 2 组/);
    const press = async (key) => {
      const resp = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/plan") &&
          r.request().postDataJSON()?.op === "save",
        { timeout: 8000 },
      );
      await page.keyboard.press(key);
      const r = await resp;
      await r.finished();
      console.log(key, r.status());
      assert.equal(r.status(), 200);
      return read();
    };
    const v4 = await press("Control+z");
    assert.equal(v4.revision, 4);
    assert.deepEqual(v4.data, before.data);
    const platform = await page.evaluate(() => navigator.platform);
    const key = /Mac|iP(ad|hone|od)/i.test(platform)
      ? "Meta+Shift+z"
      : /^Win/i.test(platform)
        ? "Control+y"
        : "Control+Shift+z";
    await page
      .getByText(/撤销上次修改|重做/)
      .first()
      .waitFor();
    const v5 = await press(key);
    assert.equal(v5.revision, 5);
    assert.deepEqual(v5.data, result.data);
    assert.notEqual(info[0].split("\n")[0], info[1].split("\n")[0]);
  },
);
