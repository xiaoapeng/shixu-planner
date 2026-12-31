import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const old = "2027-01-29",
  mon = "2027-02-01",
  tue = "2027-02-02",
  wed = "2027-02-03",
  thu = "2027-02-04";
for (const rate of [0.81])
  for (const adjust of [false, true])
    await studio(
      (p, data) => {
        const [a, b] = p.rootTasks;
        Object.assign(a, { owner: "p2", start: old });
        data.calendar = adjust ? { [wed]: false } : {};
        data.projects.push({
          ...p,
          id: "q",
          name: "联动项目",
          rootTasks: [
            {
              ...b,
              id: "other",
              name: "外部验收",
              owner: "p0",
              start: mon,
              days: 0.2,
              rate: 0.2,
              predecessors: [{ id: "a", lag: 0 }],
            },
          ],
        });
        data.projects.push({
          ...p,
          id: "r",
          name: "值守项目",
          rootTasks: [
            {
              ...b,
              id: "duty",
              name: "值守",
              owner: "p0",
              start: tue,
              days: rate,
              rate,
            },
          ],
          studio: {
            order: ["duty"],
            fixed: [{ id: "duty", from: tue, to: tue, rate }],
            batches: [],
          },
        });
      },
      async ({ row, read, btn, page, dialog, openStudio }) => {
        const before = await read();
        await row("a").locator(".studioBar").press("ArrowRight");
        await btn("预览更改").click();
        const impact = page.locator(".impact");
        for (let i = 0; i < 4; i++) {
          const hold = i === 0 && !!process.env.STUDIO_IMPACT_REPEAT;
          if (hold) {
            await btn("确认保存").focus();
            await page.keyboard.down("Enter");
          } else if (process.env.STUDIO_IMPACT_FOCUS)
            await btn("确认保存").press("Enter");
          else await btn("确认保存").click();
          await impact.waitFor();
          await btn("保存并顺延 1 项", page).waitFor();
          if (hold) {
            const focused = await page.evaluate(
              () => document.activeElement.ariaLabel,
            );
            await page.keyboard.down("Enter");
            await page.keyboard.up("Enter");
            await page.evaluate(
              () =>
                new Promise((r) =>
                  requestAnimationFrame(() => requestAnimationFrame(r)),
                ),
            );
            const state = {
              focused,
              active: await page.evaluate(() => document.activeElement.tagName),
              impact: await impact.isVisible(),
              preview: await btn("确认保存").isVisible(),
              revision: (await read()).revision,
            };
            console.log(JSON.stringify(state));
            assert.equal(state.revision, before.revision);
            assert.ok(state.impact);
          }
          if (process.env.STUDIO_IMPACT_FOCUS && i % 2)
            await btn("返回调整", page).press("Enter");
          else await page.keyboard.press("Escape");
          await impact.waitFor({ state: "hidden" });
          if (process.env.STUDIO_IMPACT_FOCUS) {
            await btn("确认保存").waitFor();
            await page.waitForFunction(
              () =>
                document
                  .querySelector(".studioShell")
                  ?.getAttribute("aria-busy") !== "true",
            );
            await page.evaluate(
              () =>
                new Promise((r) =>
                  requestAnimationFrame(() => requestAnimationFrame(r)),
                ),
            );
            const inspect = () =>
              dialog.evaluate((el) => ({
                inside: el.contains(document.activeElement),
                active: document.activeElement.tagName,
                text:
                  document.activeElement.ariaLabel ||
                  document.activeElement.innerText.slice(0, 12),
              }));
            const state = await inspect();
            await page.keyboard.press(
              process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab",
            );
            console.log(JSON.stringify({ i, state, next: await inspect() }));
            assert.ok(state.inside);
          }
          const preview = await btn("确认保存").isVisible();
          console.log({
            adjust,
            i,
            preview,
            visible: await dialog.isVisible(),
          });
          assert.ok(preview);
          assert.equal((await read()).revision, before.revision);
        }
        await btn("确认保存").click();
        await impact.waitFor();
        await btn("保存并顺延 1 项", page).click();
        await dialog.waitFor({ state: "hidden" });
        const final = await read();
        assert.equal(final.revision, before.revision + 1);
        const expected = structuredClone(before.data);
        expected.projects[0].rootTasks[0].start = mon;
        expected.projects[0].studio = {
          order: [..."abcd"],
          fixed: [],
          batches: [],
        };
        expected.projects[1].rootTasks[0].start =
          rate === 0.8 ? tue : adjust ? thu : wed;
        assert.deepEqual(final.data, expected);
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        assert.deepEqual((await read()).data, expected);
      },
    );
