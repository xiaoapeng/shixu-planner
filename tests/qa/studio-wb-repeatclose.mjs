import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p, data) => {
    p.from = "2027-01-04";
    data.projects.push({
      ...p,
      id: "q",
      name: "外部",
      rootTasks: [
        {
          ...p.rootTasks[0],
          id: "ext",
          owner: "p2",
          start: p.from,
          days: 0.35,
          rate: 0.35,
        },
      ],
    });
  },
  async ({ row, btn, dialog, page, read, openStudio }) => {
    const original = await read();
    await row("a").locator(".studioPick").click();
    await btn("分给周宁").click();
    await btn("确认落位").click();
    for (let i = 0; i < 8; i++) {
      await btn("预览更改").click();
      assert.match(
        await dialog.locator(".studioPanelBody").innerText(),
        /2027-01-05/,
      );
      await page.keyboard.press("Escape");
      console.log({
        i,
        open: await dialog.isVisible(),
        undo: await btn("撤销").isVisible(),
      });
      assert.ok(await dialog.isVisible());
      await dialog.locator(".studioPanel").waitFor({ state: "hidden" });
      assert.ok(await btn("撤销").isEnabled());
    }
    assert.equal((await read()).revision, original.revision);
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    await openStudio();
    await row("a").waitFor();
    const latest = await read();
    assert.equal(latest.revision, original.revision + 1);
    const a = latest.data.projects[0].rootTasks[0];
    assert.equal(a.start, "2027-01-04");
    assert.equal(a.profile[0], 0.65);
  },
);
