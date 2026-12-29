import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const count of [199, 200, 500]) {
  await withGroup(async ({ seed, page, url, group }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    p.features = [];
    p.rootTasks = Array.from({ length: count }, (_, i) => ({
      id: "leaf" + i,
      name: "任务" + i,
      owner: "",
      start: "2027-01-04",
      days: 1,
      rate: 1,
    }));
    await seed(data);
    await page.setViewportSize({ width: 1024, height: 640 });
    await page.goto(url + "/?" + new URLSearchParams({ group, project: p.id }));
    const last = page.locator(
      '[data-rel-row="leaf' + (count - 1) + '"] .childName',
    );
    await last.scrollIntoViewIfNeeded();
    const keyboard = process.env.WB_KEYBOARD === "1";
    const touch = process.env.WB_MOBILE === "1";
    if (keyboard) {
      await last.focus();
      await last.press("Enter");
    } else if (touch) await last.tap();
    else await last.click();
    const dlg = page.getByRole("dialog");
    await dlg.waitFor();
    await page.setViewportSize({ width: 640, height: 1024 });
    await page.waitForFunction(() => innerWidth === 640);
    const cancel = dlg.getByRole("button", { name: "取消", exact: true });
    if (touch && !keyboard) await cancel.tap();
    else await cancel.click();
    await dlg.waitFor({ state: "hidden" });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    const result = await last.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        top: r.top,
        height: innerHeight,
        focus: document.activeElement === el,
        visible: el.contains(
          document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2),
        ),
      };
    });
    console.log(count, result);
    assert.ok(result.visible, count + " 行旋转后原任务应在视口内");
    if (keyboard) assert.ok(result.focus, "关闭后键盘焦点应回到原任务");
  });
}
