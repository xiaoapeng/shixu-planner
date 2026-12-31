import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const unlink = process.env.STUDIO_LINKED_REMOVE === "1";
const direct = process.env.STUDIO_LINKED_DIRECT === "1";
const back = process.env.STUDIO_LINKED_BACK === "1";
assert.ok(!back || !unlink);
const peer = process.env.STUDIO_LINKED_PEER || "same";
assert.ok(
  ["same", "reverse", "extra", "owner", "date", "curve", "lag"].includes(peer),
);
await studio(
  (p) => {
    p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
    if (unlink) p.rootTasks[2].predecessors = [{ id: "b", lag: 0, type: "FS" }];
    p.studio = { order: [..."abcd"], batches: [], fixed: [] };
  },
  async ({ page, order, row, btn, save, read, rebase, dialog }) => {
    await row("a").locator(".studioPick").click();
    await row("b")
      .locator(".studioPick")
      .click({ modifiers: ["Shift"] });
    const link = async () => {
      if (unlink) {
        await btn("依赖 1").click();
        await btn("解除依赖").click();
        return;
      }
      await btn("连依赖").click();
      for (const id of back ? "cb" : "bc")
        await row(id).locator(".studioName").click();
      if (back) await btn("调序并连线").click();
      if (await btn("结束连线").isVisible()) await btn("结束连线").click();
    };
    if (!direct) {
      await btn("分给林晓").click();
      await link();
      await row("a").locator(".studioOwner").click();
    }
    await btn("分给周宁").click();
    if (direct) await link();
    for (const id of ["a", "b"])
      assert.equal(
        await row(id).locator(".studioOwner").getAttribute("title"),
        "周宁",
      );
    if (back) assert.deepEqual(await order(), [..."cabd"]);
    else await row("c").locator(".studioRank").press("ArrowDown");
    const { data } = await read();
    data.projects[0].studio.batches = [["a", "b"]];
    const { studio: layout, rootTasks: tasks } = data.projects[0];
    if (peer === "reverse") {
      layout.batches = [["b", "a"]];
      layout.order = [..."bacd"];
    }
    if (peer === "extra") {
      tasks[2].owner = "p2";
      layout.batches = [["a", "b", "c"]];
    }
    if (peer === "owner") tasks[0].owner = tasks[1].owner = "p0";
    if (peer === "date") tasks[0].start = tasks[1].start = "2027-02-01";
    if (peer === "curve") tasks[0].profile = [0.15, 0.65, 0.2];
    if (peer === "lag")
      tasks[2].predecessors = [{ id: "b", lag: 1, type: "FS" }];
    await save(data);
    await rebase();
    if (back && ["same", "reverse"].includes(peer)) {
      await btn("调序并连线").waitFor();
      assert.match(
        await dialog.locator(".studioPanelBody").innerText(),
        /第 2 步/,
      );
      await btn("取消").click();
      assert.deepEqual((await read()).data, data);
      await btn("核对新版本").click();
      await btn("重算并核对").click();
      await btn("调序并连线").click();
      assert.deepEqual(
        await order(),
        peer === "reverse" ? [..."cbad"] : [..."cabd"],
      );
    }
    const alert = await dialog
      .locator(".studioPanel.rebase [role=alert]")
      .allInnerTexts();
    console.log({ direct, alert });
    assert.deepEqual((await read()).data, data);
    if (peer !== "same" && peer !== "reverse") {
      assert.match(alert.join(" "), /第 [123] 步未完成/);
      if (peer === "lag") assert.match(alert.join(" "), /第 2 步未完成.*依赖/);
      assert.equal((await read()).revision, 3);
      return;
    }
    assert.deepEqual(alert, []);
    if (!back) {
      await btn("撤销").click();
      assert.deepEqual(await order(), layout.order);
    }
    await btn("撤销").click();
    assert.deepEqual(await order(), layout.order);
    assert.ok(await btn("撤销").isDisabled());
    assert.ok(await btn("预览更改").isDisabled());
    if (!back) await btn("重做").click();
    await btn("重做").click();
    await btn("预览更改").click();
    await btn("确认保存").click();
    if (!unlink) await btn("保留风险并保存", page).click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    data.projects[0].studio.order = back
      ? peer === "reverse"
        ? [..."cbad"]
        : [..."cabd"]
      : peer === "reverse"
        ? [..."badc"]
        : [..."abdc"];
    if (unlink) delete tasks[2].predecessors;
    else if (back) tasks[1].predecessors = [{ id: "c", lag: 0, type: "FS" }];
    else tasks[2].predecessors = [{ id: "b", lag: 0, type: "FS" }];
    assert.deepEqual(latest.data, data);
    assert.equal(latest.revision, 4);
  },
);
