import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.rootTasks[1].owner = "p2";
    p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
  },
  async ({ row, dialog, btn, read, save, rebase, page }) => {
    await row("b").locator(".studioName").click();
    const input = dialog.getByLabel("批次起点");
    await input.fill("2027-01-29");
    await btn("全局").click();
    const d = (await read()).data,
      p = d.projects[0];
    const seed = p.rootTasks[1];
    p.rootTasks = [];
    delete p.studio;
    await save(d);
    await rebase();
    await dialog.locator(".studioEmpty").waitFor();
    assert.equal(await dialog.locator("[data-studio-task]").count(), 0);
    const next = (await read()).data;
    next.projects[0].rootTasks = [
      { ...seed, id: "x", name: "新任务" },
      { ...seed, id: "y", name: "后继", predecessors: [{ id: "x", lag: 0 }] },
    ];
    next.projects[0].studio = {
      order: ["x", "y"],
      batches: [["x", "y"]],
      fixed: [],
    };
    await save(next);
    await rebase();
    await row("x").waitFor();
    const summary = dialog.locator(".studioSummary");
    console.log({
      summary: await summary.innerText(),
      start: await input.inputValue(),
      enabled: await input.isEnabled(),
    });
    assert.ok(await input.isDisabled());
    await row("y").locator(".studioName").click();
    await input.fill("2027-02-01");
    await btn("确认落位").click();
    await btn("全局").click();
    assert.equal(await dialog.locator("[data-studio-edge]").count(), 1);
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    const latest = await read();
    assert.equal(latest.revision, 5);
    assert.deepEqual(
      latest.data.projects[0].rootTasks.map((t) => [t.id, t.start]),
      [
        ["x", "2027-02-01"],
        ["y", "2027-02-02"],
      ],
    );
  },
  "2027-01-14",
);
