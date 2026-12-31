import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const later = process.env.STUDIO_WIRE_LATER === "1";
const baseRevision = later ? 4 : 3;
const proceed = later ? "按 V4 重算后续草稿" : "保留已保存的操作并重算";
const assign = process.env.STUDIO_WIRE_ASSIGN === "1";
await studio(
  (p) => {
    p.studio = {
      order: [...(assign ? "adbc" : "abcd")],
      fixed: [],
      batches: [],
    };
    p.rootTasks.forEach((t, i) =>
      Object.assign(t, {
        name: ["前", "前、中", "后", "中、后"][i],
        owner: assign ? "" : "p2",
        start: assign ? "" : "2027-01-0" + (4 + i),
      }),
    );
  },
  async ({ page, dialog, btn, row, read, openStudio, save, rebase }) => {
    let pending;
    await page.route("**/api/plan", (route) => {
      const req = route.request();
      if (!pending && req.postDataJSON()?.op === "save") {
        pending = { url: req.url(), data: req.postDataJSON() };
        return route.abort("failed");
      }
      return route.continue();
    });
    if (assign) {
      for (const ids of ["ad", "bc"]) {
        await row(ids[0]).locator(".studioPick").click();
        await row(ids[1])
          .locator(".studioPick")
          .click({ modifiers: ["Shift"] });
        await btn("分给林晓").click();
      }
    } else {
      await btn("连依赖").click();
      for (const id of "adbc") await row(id).locator(".studioName").click();
      await btn("结束连线").click();
      await btn("依赖 2").waitFor();
    }
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.locator("[data-save-pending=true]").waitFor();
    await page.keyboard.press("Escape");
    for (let i = 0; i < 2; i++) await btn("撤销").click();
    await row("a").locator(".studioRank").press("ArrowDown");
    if (process.env.STUDIO_WIRE_RELOAD === "1") {
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
    }
    const res = await page.request.post(pending.url, {
      headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
      data: pending.data,
    });
    assert.equal(res.status(), 200);
    const { data, revision } = await read();
    assert.equal(revision, 3);
    if (assign)
      assert.deepEqual(data.projects[0].studio.batches, [
        ["a", "d"],
        ["b", "c"],
      ]);
    else
      assert.deepEqual(
        data.projects[0].rootTasks
          .slice(2)
          .map((t) => t.predecessors.map((p) => p.id)),
        [["b"], ["a"]],
      );
    await rebase();
    const list = dialog.locator(".studioPanel.receipt li");
    await list.first().waitFor();
    const names = await list.allInnerTexts();
    console.log(names);
    assert.equal(names.length, 2);
    assert.deepEqual(
      names,
      assign
        ? [
            "第 1 步 · 分配负责人 · 前、「中、后」",
            "第 2 步 · 分配负责人 · 「前、中」、后",
          ]
        : [
            "第 1 步 · 添加依赖 · 前 → 「中、后」",
            "第 2 步 · 添加依赖 · 「前、中」 → 后",
          ],
    );
    if (later) {
      for (const t of data.projects[0].rootTasks) t.name = "新名字" + t.id;
      if (!assign) delete data.projects[0].rootTasks[3].predecessors;
      await save(data);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await dialog
        .locator(".studioPanel.receipt")
        .getByText(/上次提交已写入 V3，当前为 V4/)
        .waitFor();
      assert.deepEqual(await list.allInnerTexts(), names);
      await btn(proceed).waitFor();
    }
    await btn("返回草稿").click();
    await rebase();
    assert.deepEqual(await list.allInnerTexts(), names);
    await btn(proceed).click();
    if (assign) {
      assert.match(
        await dialog.locator(".studioPanelBody").innerText(),
        /第 1 步未完成.*批次成员已变化/,
      );
      assert.deepEqual((await read()).data, data);
      await btn("返回草稿").click();
      await btn("撤销").click();
      await rebase();
      await btn(proceed).click();
      assert.equal(await btn("预览更改").isDisabled(), true);
      assert.deepEqual((await read()).data, data);
      assert.equal((await read()).revision, baseRevision);
    } else {
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const saved = await read();
      console.log(saved.revision, saved.data.projects[0].studio);
      assert.equal(saved.revision, baseRevision + 1);
      data.projects[0].studio.order = [..."bacd"];
      assert.deepEqual(saved.data, data);
    }
  },
);
