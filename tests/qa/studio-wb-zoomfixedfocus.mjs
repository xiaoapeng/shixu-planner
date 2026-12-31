import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const desktop = !!process.env.STUDIO_FOCUS_DESKTOP;
const rotate = process.env.STUDIO_FOCUS_ROTATE;
const existing = !!process.env.STUDIO_FOCUS_EXISTING;
process.env.WB_MOBILE = desktop ? "0" : "1";
const errors = [];
for (const [width, height] of desktop
  ? [
      [1024, 360],
      [1280, 480],
      [1280, 800],
    ]
  : [
      [568, 320],
      [667, 375],
      [844, 390],
      [390, 844],
    ]) {
  await studio(
    (p) => {
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
      if (existing) {
        Object.assign(p.rootTasks[1], {
          start: "2027-01-04",
          days: 0.1,
          rate: 0.1,
        });
        p.studio.batches = [];
        p.studio.fixed = [
          { id: "b", from: "2027-01-04", to: "2027-01-04", rate: 0.1 },
        ];
      }
    },
    async ({ page, row, btn, dialog, save, read, rebase }) => {
      await btn("全局").click();
      await row("b").locator(".studioName").click();
      if (existing) await btn("编辑固定投入", dialog.locator(".studioOps")).click();
      else {
        await btn("单项操作").click();
        await btn("将本项设为固定投入").click();
      }
      const fields = [
        "固定投入负责人",
        "固定开始日期",
        "固定结束日期",
        "每工作日投入（人日）",
      ].map((k) => dialog.getByLabel(k));
      await fields[1].fill("2027-01-29");
      await fields[2].fill("2027-02-03");
      await fields[3].fill("0.23");
      const data = (await read()).data;
      data.calendar["2027-01-30"] = true;
      await save(data);
      await page.setViewportSize(
        rotate ? { width: height, height: width } : { width, height },
      );
      await rebase();
      await fields[0].waitFor();
      const inspect = async (key) => {
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
        const v = await page.evaluate(() => {
          const active = document.activeElement,
            box = active.getBoundingClientRect(),
            top = document.elementFromPoint(
              box.x + box.width / 2,
              box.y + box.height / 2,
            );
          return {
            tag: active.tagName,
            value: active.value,
            actionsTop: Math.floor(
              document.querySelector(".studioActions").getBoundingClientRect()
                .top,
            ),
            label:
              active.labels?.[0]?.innerText.split("\n")[0] ||
              active.textContent?.slice(0, 15),
            top: Math.floor(box.y),
            bottom: Math.ceil(box.bottom),
            hit: !!top && active.contains(top),
            visible: [box.top + 2, box.bottom - 2].every((y) =>
              active.contains(
                document.elementFromPoint(box.x + box.width / 2, y),
              ),
            ),
            occludedBy: top?.className,
          };
        });
        console.log(width, key, v);
        if (!v.hit || (rotate && !v.visible)) errors.push({ width, key, ...v });
        return v;
      };
      await inspect("initial");
      for (let i = 1; i <= 12; i++) {
        await page.keyboard.press("Tab");
        const state = await inspect(i);
        if (
          rotate &&
          state.label === (rotate === "end" ? "固定结束日期" : "固定开始日期")
        ) {
          await page.setViewportSize({ width, height });
          const turned = await inspect("rotated");
          if (!turned.hit && process.env.STUDIO_FOCUS_EDIT) {
            await page.keyboard.press("ArrowUp");
            await inspect("changed");
          }
          break;
        }
        if (
          !state.hit &&
          state.label === "固定开始日期" &&
          process.env.STUDIO_FOCUS_EDIT
        ) {
          await page.keyboard.press("ArrowUp");
          await inspect("changed");
          break;
        }
        if (state.label === "应用固定投入") break;
      }
      assert.equal((await read()).revision, 3);
      assert.equal(await fields[3].inputValue(), "0.23");
      if (!errors.some((e) => e.width === width)) {
        const apply = btn("应用固定投入");
        if (desktop) await apply.click();
        else await apply.tap();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const latest = await read();
        assert.equal(latest.revision, 4);
        assert.equal(latest.data.projects[0].rootTasks[1].days, 1.15);
      }
    },
  );
}
assert.deepEqual(errors, []);
