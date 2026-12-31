import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.studio = { order: [..."abcd"], fixed: [], batches: [] };
    p.rootTasks.forEach((t, i) =>
      Object.assign(t, {
        name: ["前", "前、中", "后", "中、后"][i],
        owner: "p2",
        start: "2027-01-0" + (4 + i),
      }),
    );
  },
  async ({ page, dialog, btn, row, read, openStudio, rebase }) => {
    const peer = process.env.STUDIO_WIRE_PEER === "1";
    const winner = Number(process.env.STUDIO_WIRE_WINNER || 0),
      mask = Number(process.env.STUDIO_WIRE_MASK ?? 3);
    const pending = [];
    await page.route("**/api/plan", (route) => {
      const req = route.request();
      if (req.postDataJSON()?.op === "save" && pending.length < 2) {
        pending.push({ url: req.url(), data: req.postDataJSON() });
        return route.abort("failed");
      }
      return route.continue();
    });
    for (const [i, ids] of ["ad", "bc"].entries()) {
      await btn("连依赖").click();
      for (const id of ids) await row(id).locator(".studioName").click();
      await btn("结束连线").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.locator(".studioPanelBody .studioWarn").waitFor();
      await page.keyboard.press("Escape");
      await btn("撤销").click();
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      if (mask & (1 << i)) await page.reload();
      await openStudio();
      await row("a").waitFor();
      assert.match(await dialog.innerText(), /保存待核对/);
    }
    assert.equal(pending.length, 2);
    await row("a").locator(".studioRank").press("ArrowDown");
    assert.notEqual(pending[0].data.writeId, pending[1].data.writeId);
    const otherId = crypto.randomUUID();
    if (peer) {
      const { url, data } = pending[winner];
      const other = await page.request.post(url, {
        headers: { origin: new URL(url).origin, "x-shixu": "1" },
        data: { ...data, writeId: otherId },
      });
      assert.equal(other.status(), 200);
    }
    for (const index of [winner, 1 - winner]) {
      const { url, data } = pending[index];
      const res = await page.request.post(url, {
        headers: { origin: new URL(url).origin, "x-shixu": "1" },
        data,
      });
      console.log(index, res.status());
      assert.equal(res.status(), !peer && index === winner ? 200 : 409);
    }
    const { revision, data, confirmedWrite } = await read();
    assert.equal(revision, 3);
    assert.equal(confirmedWrite, peer ? otherId : pending[winner].data.writeId);
    assert.deepEqual(
      data.projects[0].rootTasks.flatMap((t) =>
        (t.predecessors ?? []).map((p) => p.id + t.id),
      ),
      [winner ? "bc" : "ad"],
    );
    await rebase();
    if (peer) {
      assert.equal(await dialog.locator(".studioPanel.receipt").count(), 0);
      assert.doesNotMatch(
        await dialog.innerText(),
        /上次提交已(?:写入|保存)|已写入计划 V3/,
      );
    } else {
      const list = dialog.locator(".studioPanel.receipt li");
      await list.first().waitFor();
      const names = await list.allInnerTexts();
      console.log(mask, winner, names);
      assert.deepEqual(names, [
        winner
          ? "第 1 步 · 添加依赖 · 「前、中」 → 后"
          : "第 1 步 · 添加依赖 · 前 → 「中、后」",
      ]);
      await btn("保留已保存的操作并重算").click();
    }
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 4);
    data.projects[0].studio.order = [..."bacd"];
    assert.deepEqual(latest.data, data);
  },
);
