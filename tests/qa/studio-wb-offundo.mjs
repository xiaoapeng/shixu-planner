import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const failed = [];
const mon = "2027-01-04",
  tue = "2027-01-05";
for (const refit of [true, false])
  for (const off of [true, false])
    for (const other of [true, false])
      await studio(
        (p, data) => {
          p.from = mon;
          Object.assign(p.rootTasks[0], {
            owner: "p2",
            start: mon,
            ...(refit
              ? { days: 1, rate: 1, profile: [0.55] }
              : { days: 0.55, rate: 0.55 }),
          });
          p.rootTasks[2].owner = "p0";
          p.studio = { order: [..."abcd"], fixed: [], batches: [] };
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            studio: undefined,
            rootTasks: [
              {
                ...p.rootTasks[1],
                id: "ext",
                owner: "p2",
                start: tue,
                days: 0.45,
                rate: 0.45,
              },
            ],
          });
        },
        async ({ page, btn, row, dialog, read, save, rebase }) => {
          if (other) {
            await row("c").locator(".studioName").click();
            await btn("确认落位").click();
          }
          if (refit) {
            await row("a").locator(".studioName").click();
            await btn("按余量重排").click();
          } else await row("a").locator(".studioBar").press("ArrowRight");
          const data = (await read()).data;
          if (off && refit) data.projects[1].rootTasks[0].start = mon;
          else if (off) data.calendar[mon] = false;
          else data.projects[1].name += "改";
          await save(data);
          await rebase();
          const snapshot = async () => {
            const preview = await btn("预览更改").isEnabled();
            let delta = "";
            if (preview) {
              await btn("预览更改").click();
              delta = await dialog.locator(".studioPanelBody").innerText();
              await page.keyboard.press("Escape");
            }
            return { preview, undo: await btn("撤销").isEnabled(), delta };
          };
          const before = await snapshot();
          if (before.undo) await btn("撤销").click();
          const after = await snapshot();
          console.log({
            refit,
            off,
            other,
            undo: before.undo,
            pre: before.preview,
            post: after.preview,
            same: before.delta === after.delta,
            again: after.undo,
          });
          if (off && (before.undo !== other || after.preview || after.undo))
            failed.push({ refit, off, other, before, after });
          if (!off) {
            assert.ok(before.preview && before.undo);
            assert.equal(after.preview, other);
          }
          assert.equal((await read()).revision, 3);
        },
      );
assert.deepEqual(failed, []);
