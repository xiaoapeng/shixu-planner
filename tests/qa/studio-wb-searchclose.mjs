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
    for (const value of ["2027-01-29", "", "2027-01-29"]) {
      await row("a").locator(".studioName").click();
      await field.fill(value);
      await row("a").locator(".studioPick").click();
      await input.fill("周宁");
      await input.press("Escape");
      assert.equal(await input.inputValue(), "");
      assert.ok(await input.isVisible());
      await close();
      assert.equal(await field.inputValue(), value);
      const snapshot = async () =>
        page.evaluate(() => [
          document.activeElement.tagName,
          document.activeElement.className,
          !!document.querySelector("dialog.planningStudio[open]"),
          document.querySelector(".studioPanel")?.innerText.slice(-86),
        ]);
      console.log("before", value, await snapshot());
      await page.keyboard.press("Escape");
      console.log("after", await snapshot());
      await btn("保留并退出").waitFor({ timeout: 1500 });
      await close();
      assert.equal(await field.inputValue(), value);
      assert.equal((await read()).revision, initial.revision);
    }
    await row("a").locator(".studioPick").click();
    await input.fill("周宁");
    const person = btn("分给周宁");
    await person.getByText(/预计 2\/1 完成/).waitFor();
    await person.click();
    await btn("确认落位").click();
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
