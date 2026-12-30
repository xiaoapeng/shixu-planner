import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p, data) => {
    p.from = "2027-01-04";
    p.rootTasks[0].owner = "p0";
    data.projects.push({
      ...p,
      id: "q",
      name: "外项",
      rootTasks: [
        {
          ...p.rootTasks[0],
          id: "ext",
          owner: "p2",
          start: "2027-01-29",
          days: 0.42,
          rate: 0.42,
        },
      ],
    });
  },
  async ({ row, page, btn, dialog, read, openStudio }) => {
    const initial = await read();
    const field = dialog.getByLabel("批次起点");
    const input = dialog.getByLabel("搜索负责人");
    const panel = dialog.locator(".studioPanel");
    const close = async () => {
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "hidden" });
      assert.ok(await dialog.isVisible());
    };
    await row("c").locator(".studioRank").press("ArrowDown");
    await row("a").locator(".studioName").click();
    await field.fill("2027-01-29");
    await row("a").locator(".studioPick").click();
    await input.fill("周宁");
    await btn("分给周宁").click();
    await btn("确认落位").click();
    const platform = await page.evaluate(() => navigator.platform);
    const apple = /Mac|iP(ad|hone|od)/i.test(platform);
    for (let round = 0; round < 5; round++) {
      await page.keyboard.press(apple ? "Meta+z" : "Control+z");
      assert.ok(await btn("重做").isEnabled());
      await page.keyboard.press(
        apple
          ? "Meta+Shift+z"
          : /^Win/i.test(platform)
            ? "Control+y"
            : "Control+Shift+z",
      );
      assert.ok(await btn("重做").isDisabled());
      const tag = await page.evaluate(() => document.activeElement.tagName);
      await page.keyboard.press("Escape");
      console.log({ round, tag, open: await dialog.isVisible() });
      await btn("保留并退出").waitFor({ timeout: 1500 });
      await close();
    }
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    await openStudio();
    await row("a").waitFor();
    const latest = await read();
    const p = latest.data.projects[0],
      a = p.rootTasks[0];
    assert.equal(latest.revision, initial.revision + 1);
    assert.deepEqual(p.studio.order, [..."abdc"]);
    assert.equal(a.start, "2027-01-29");
    assert.equal(a.profile[0], 0.58);
    console.log({ start: a.start, profile: a.profile });
  },
);
