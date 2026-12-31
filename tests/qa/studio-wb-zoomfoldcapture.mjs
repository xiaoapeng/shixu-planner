import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const mobile = process.env.WB_MOBILE === "1";
for (const branch of ["fold", "stay"])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.to = "2027-01-20";
      Object.assign(p.rootTasks[0], { owner: "p0", start: "2027-01-04" });
      Object.assign(p.rootTasks[1], { owner: "p0", start: "2027-01-05" });
      p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
    },
    async ({ page, dialog, row, btn, read, order }) => {
      const settle = () =>
        page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      const pos = async (el) => {
        const r = await el.boundingBox();
        return [r.x + r.width / 2, r.y + r.height / 2];
      };
      const active = () =>
        page.evaluate(
          () =>
            document.activeElement.getAttribute("aria-label") ||
            document.activeElement.className ||
            document.activeElement.tagName,
        );
      const dragging = () => dialog.locator("[data-gesture-active]").count();
      const rank = (id) => row(id).locator(".studioRank");
      const dev = mobile ? await page.context().newCDPSession(page) : null;
      const send = (type, [x, y] = []) =>
        dev.send("Input.dispatchTouchEvent", {
          type: "touch" + type,
          touchPoints: type === "End" ? [] : [{ x, y, id: 1 }],
        });
      if (branch === "fold") {
        if (mobile) {
          await btn("折叠A批").focus();
          await send("Start", await pos(rank("b")));
          await send("Move", await pos(rank("c")));
        } else {
          await page.mouse.move(...(await pos(rank("b"))));
          await page.mouse.down();
          await page.mouse.move(...(await pos(rank("c"))), { steps: 4 });
        }
        await dialog.locator("[data-gesture-active]").first().waitFor();
        const tab = [];
        for (let i = 0; i < 12; i++) {
          tab.push(await active());
          if (tab.at(-1) === "折叠A批") break;
          await page.keyboard.press("Shift+Tab");
        }
        console.log(tab);
        assert.equal(await active(), "折叠A批");
        await page.keyboard.press("Enter");
        await btn("展开A批").waitFor();
        await settle();
        if (mobile) await send("End");
        else await page.mouse.up();
        await settle();
      } else await btn("折叠A批").click();
      const stale = await dragging();
      const initial = (await order()).join("");
      if (mobile) {
        await send("Start", await pos(rank("c")));
        await send("Move", await pos(rank("d")));
        await send("End");
      } else {
        await page.mouse.move(...(await pos(rank("c"))));
        await page.mouse.down();
        await page.mouse.move(...(await pos(rank("d"))), { steps: 4 });
        await page.mouse.up();
      }
      await settle();
      const changed = (await order()).join(""),
        blocked = await dragging(),
        preview = await btn("预览更改").isEnabled();
      if (preview) {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const latest = await read(),
        saved = latest.data.projects[0].studio.order.join("");
      console.log(
        JSON.stringify({
          branch,
          stale,
          initial,
          changed,
          blocked,
          preview,
          saved,
          rev: latest.revision,
        }),
      );
      assert.equal(initial, "acd");
      results.push([stale, changed, saved]);
    },
  );
assert.deepEqual(results, [
  [0, "adc", "abdc"],
  [0, "adc", "abdc"],
]);
