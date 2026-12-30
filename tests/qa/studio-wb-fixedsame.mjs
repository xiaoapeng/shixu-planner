import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    Object.assign(p.rootTasks[0], {
      owner: "p2",
      rate: 0.2,
      days: 0.4,
      start: "2027-01-04",
    });
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [],
      fixed: [{ id: "a", from: "2027-01-04", to: "2027-01-05", rate: 0.2 }],
    };
  },
  async ({ row, dialog, btn, read }) => {
    const before = await read();
    console.log(before.data.projects[0].studio.fixed);
    await row("a").locator(".studioFixed").click();
    await btn("应用固定投入").click();
    if (await btn("预览更改").isEnabled()) {
      await btn("预览更改").click();
      console.log(await dialog.locator(".studioPanelBody").innerText());
      await btn("确认保存").click();
      await btn("确认保存").waitFor({ state: "hidden" });
    }
    const after = await read();
    assert.deepEqual(after.data, before.data);
    assert.equal(after.revision, before.revision);
  },
);
