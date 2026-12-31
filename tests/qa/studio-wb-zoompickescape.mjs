import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const mobile = process.env.WB_MOBILE === "1";
const cancel = mobile && !!process.env.STUDIO_PICK_CANCEL;
const outside = !!process.env.STUDIO_PICK_OUTSIDE;
for (const mode of mobile ? ["pick", "complete"] : ["pick", "rank", "complete"])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ row, btn, dialog, page, read }) => {
      const pick = (id) =>
        row(id).locator(mode === "rank" ? ".studioRank" : ".studioPick");
      const field = dialog.getByLabel("搜索负责人");
      const pos = async (el) => {
        const r = await el.boundingBox();
        return [r.x + r.width / 2, r.y + r.height / 2];
      };
      const state = async () => ({
        panel: await field.isVisible(),
        query: (await field.isVisible()) ? await field.inputValue() : null,
        pressed: await dialog
          .locator('.studioPick[aria-pressed="true"]')
          .evaluateAll((nodes) =>
            nodes
              .map((n) => n.closest("[data-studio-task]").dataset.studioTask)
              .join(""),
          ),
        drag: await dialog.locator("[data-gesture-active]").count(),
      });
      await row("a").locator(".studioPick").click();
      await field.fill("林晓");
      await btn("分给林晓").waitFor();
      const before = await state();
      assert.equal(before.pressed, "a");
      const modifier = await page.evaluate(() =>
        navigator.platform.includes("Mac") ? "Meta" : "Control",
      );
      const dev = mobile ? await page.context().newCDPSession(page) : null;
      const send = (type, [x, y] = []) =>
        dev.send("Input.dispatchTouchEvent", {
          type: "touch" + type,
          modifiers: modifier === "Meta" ? 4 : 2,
          touchPoints: ["End", "Cancel"].includes(type)
            ? []
            : [{ x, y, id: 1 }],
        });
      await page.keyboard.down(modifier);
      if (mobile) {
        const source = pick("c");
        if (!process.env.STUDIO_PICK_SEARCH)
          await source.evaluate((e) => e.focus({ preventScroll: true }));
        const check = await source.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
          );
        });
        assert.ok(check, mode);
        await send("Start", await pos(source));
        await send("Move", await pos(pick("d")));
      } else {
        await page.mouse.move(...(await pos(pick("c"))));
        await page.mouse.down();
        await page.mouse.move(...(await pos(pick("d"))), { steps: 4 });
      }
      await dialog
        .locator("[data-gesture-active]")
        .first()
        .waitFor({ timeout: 1500 });
      const during = await state();
      await page.keyboard.up(modifier);
      if (process.env.STUDIO_PICK_SEARCH && mode !== "complete") {
        let tabs = 0;
        while (
          !(await field.evaluate((e) => e === document.activeElement)) &&
          tabs++ < 60
        )
          await page.keyboard.press("Tab");
        assert.ok(tabs < 60);
        console.log({ tabs });
      }
      if (mode !== "complete" && outside) {
        if (mobile) await send("Move", [30, 50]);
        else await page.mouse.move(30, 50);
      } else if (mode !== "complete" && !cancel) {
        await page.keyboard.down("Escape");
        if (process.env.STUDIO_PICK_REPEAT) {
          console.log("first", await state());
          await page.keyboard.down("Escape");
        }
        await page.keyboard.up("Escape");
      }
      if (mobile) await send(cancel && mode !== "complete" ? "Cancel" : "End");
      else await page.mouse.up();
      const after = await state();
      console.log(JSON.stringify({ mode, before, during, after }));
      assert.equal((await read()).revision, 2);
      if (mode !== "complete") assert.deepEqual(after, before);
      results.push(after);
    },
  );
assert.equal(results.at(-1).pressed, "acd");
