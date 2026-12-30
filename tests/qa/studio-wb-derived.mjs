import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[0].owner = "p2";
  },
  async ({ row, dialog, read, save, rebase, btn }) => {
    await row("a").locator(".studioName").click();
    await dialog.getByLabel("批次起点").fill("2027-01-04");
    await btn("确认落位").click();
    await row("a").locator(".studioOwner").click();
    await btn("分给林晓").click();
    const latest = await read();
    Object.assign(latest.data.projects[0].rootTasks[1], {
      owner: "p2",
      start: "2027-01-04",
    });
    await save(latest.data);
    await rebase();
    console.log((await dialog.innerText()).slice(-188));
    assert.ok(
      await btn("预览更改").isEnabled(),
      "另一人只改 B，应能按新余量重新试排 A",
    );
  },
);
