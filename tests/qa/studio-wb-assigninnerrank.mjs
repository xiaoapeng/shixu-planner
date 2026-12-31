import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const whole = process.env.STUDIO_INNER_WHOLE === "1";
const direct = process.env.STUDIO_INNER_DIRECT === "1";
const peer = process.env.STUDIO_INNER_PEER || "same";
assert.ok(
  ["same", "reverse", "extra", "owner", "date", "curve"].includes(peer),
);
await studio(
  (p) => {
    p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
    p.studio = { order: [..."abcd"], batches: [], fixed: [] };
  },
  async ({ order, row, btn, save, read, rebase, dialog }) => {
    await row("a").locator(".studioPick").click();
    await row("b")
      .locator(".studioPick")
      .click({ modifiers: ["Shift"] });
    if (!direct) {
      await btn("分给林晓").click();
      await row(whole ? "b" : "a")
        .locator(".studioRank")
        .press("ArrowDown");
      assert.deepEqual(await order(), whole ? [..."cabd"] : [..."bacd"]);
      await row("a").locator(".studioOwner").click();
    }
    await btn("分给周宁").click();
    if (direct)
      await row(whole ? "b" : "a")
        .locator(".studioRank")
        .press("ArrowDown");
    for (const id of ["a", "b"])
      assert.equal(
        await row(id).locator(".studioOwner").getAttribute("title"),
        "周宁",
      );
    if (!whole) await row("c").locator(".studioRank").press("ArrowDown");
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
    await save(data);
    await rebase();
    const alert = await dialog
      .locator(".studioPanel.rebase [role=alert]")
      .allInnerTexts();
    console.log({ direct, alert });
    assert.deepEqual((await read()).data, data);
    if (peer !== "same" && peer !== "reverse") {
      assert.match(alert.join(" "), /第 [123] 步未完成/);
      assert.equal((await read()).revision, 3);
      return;
    }
    assert.deepEqual(alert, []);
    await btn("撤销").click();
    if (!whole && peer === "same") {
      assert.deepEqual(await order(), [..."bacd"]);
      await btn("撤销").click();
      assert.deepEqual(await order(), [..."abcd"]);
    }
    assert.ok(await btn("撤销").isDisabled());
    assert.ok(await btn("预览更改").isDisabled());
    await btn("重做").click();
    if (!whole && peer === "same") await btn("重做").click();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    data.projects[0].studio.order = whole
      ? peer === "reverse"
        ? [..."cbad"]
        : [..."cabd"]
      : [..."badc"];
    if (!whole) data.projects[0].studio.batches = [["b", "a"]];
    assert.deepEqual(latest.data, data);
    assert.equal(latest.revision, 4);
  },
);
