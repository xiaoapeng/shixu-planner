import { schedule } from "../../src/domain/plan.ts";
import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
const crossYear = process.env.STUDIO_RECEIPT_YEAR === "1";
const dates = crossYear
  ? ["2027-12-31", "2028-01-01", "2028-01-02", "2028-01-03", "2028-01-04"]
  : ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"];
const fractional = !!process.env.STUDIO_LAST_CENT;
for (const delta of fractional ? [-1, 0, 1] : [0])
  for (const tail of fractional ? [true] : [false, true])
    for (const when of ["before", "during"])
      for (const undoRemote of [false, true]) {
        await studio(
          (p, data) => {
            p.from = dates[0];
            if (crossYear) {
              p.to = "2028-01-31";
              data.calendar[dates[1]] = true;
              data.calendar[dates[2]] = true;
            }
            p.studio = { order: [..."abcd"], fixed: [], batches: [] };
            p.rootTasks[2].owner = p.rootTasks[0].owner = "p2";
            data.projects.push({
              ...p,
              id: "q",
              name: "外部",
              studio: undefined,
              rootTasks: [
                {
                  ...p.rootTasks[0],
                  id: "ext",
                  start: p.from,
                  days: 0.35,
                  rate: 0.35,
                },
              ],
            });
          },
          async ({ page, dialog, row, btn, read, save, openStudio }) => {
            const initial = await read();
            let pending;
            await page.route("**/api/plan", (route) => {
              const req = route.request(),
                data = req.postDataJSON();
              if (data.op === "save" && !pending) {
                pending = { url: req.url(), data };
                return route.abort("failed");
              }
              return route.continue();
            });
            await row("a").locator(".studioName").click();
            await btn("确认落位").click();
            await btn("预览更改").click();
            await btn("确认保存").click();
            await dialog.locator("[data-save-pending=true]").waitFor();
            await page.keyboard.press("Escape");
            await btn("撤销").click();
            assert.ok(await btn("预览更改").isDisabled());
            if (tail) {
              await row("c").locator(".studioName").click();
              await btn("确认落位").click();
            }
            const res = await page.request.post(pending.url, {
              headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
              data: pending.data,
            });
            assert.equal(res.status(), 200);
            assert.equal((await read()).revision, 3);

            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
            const review = async () => {
              await btn("核对新版本").click();
              await btn("重算并核对").click();
            };
            if (when === "during") await review();
            const current = await read();
            const newer = undoRemote ? initial.data : current.data;
            newer.projects[1].rootTasks[0].rate =
              newer.projects[1].rootTasks[0].days = undoRemote ? 0.7 : 0.2;
            if (fractional) {
              newer.calendar[dates[1]] = false;
              const limit = ((undoRemote ? 30 : 80) + delta) / 100;
              newer.projects[1].rootTasks.push({
                ...newer.projects[1].rootTasks[0],
                id: "last",
                name: "尾日",
                start: undoRemote ? dates[2] : dates[3],
                rate: limit,
                days: limit,
              });
            }
            await save(newer);
            const poll = page.waitForResponse(
              (r) =>
                r.url().endsWith("/api/plan") &&
                r.request().postDataJSON().op === "poll" &&
                r.request().postDataJSON().revision === 3,
            );
            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            await (await poll).finished();
            await dialog
              .locator(".studioFlash")
              .filter({ hasText: /V3.*V4/ })
              .waitFor();
            if (when === "before") await review();
            await btn("按 V4 重算后续草稿").click();
            const text = await dialog.innerText();
            const a = (await read()).data.projects[0].rootTasks[0];
            console.log({
              when,
              tail,
              undoRemote,
              start: a.start,
              feedback: text
                .split("\n")
                .filter((x) => /重算|无需|包含|核对|V4/.test(x))
                .slice(-4),
            });
            if (!a.start && text.includes("最新计划已包含这些调整"))
              failed.push(when);
            assert.match(text, /V3.*V4/);
            assert.equal(a.start, undoRemote ? "" : dates[0]);
            assert.equal((await read()).revision, 4);
            if (tail) {
              await btn("预览更改").click();
              await btn("确认保存").click();
              await dialog.waitFor({ state: "hidden" });
              await page.reload();
              const latest = await read();
              assert.equal(latest.revision, 5);
              assert.deepEqual(latest.data.projects[1], newer.projects[1]);
              const [saved, , c] = latest.data.projects[0].rootTasks;
              assert.deepEqual(saved, a);
              const loads = schedule(c, latest.data.calendar).slots.map(
                (s) => s.load,
              );
              await openStudio();
              await row("c").waitFor();
              const visibleTitles = () =>
                row("c")
                  .locator(".studioBar span[title]")
                  .evaluateAll((spans) => spans.map((s) => s.title));
              const titles = await visibleTitles();
              if (crossYear) {
                assert.equal(titles.length, 1);
                await btn("下月").click();
                const january = await visibleTitles();
                await btn("上月").click();
                assert.deepEqual(await visibleTitles(), titles);
                titles.push(...january);
              }
              assert.deepEqual(
                titles,
                loads.map(
                  (v, i) =>
                    dates[i + Number(fractional && i > 0)] +
                    " · " +
                    v +
                    " 人日",
                ),
              );
              console.log(titles);
              assert.deepEqual(
                loads,
                delta === 1
                  ? undoRemote
                    ? [0.3, 0.69, 0.01]
                    : [0.15, 0.65, 0.19, 0.01]
                  : undoRemote
                    ? [0.3, 0.7]
                    : [0.15, 0.65, 0.2],
              );
            }
          },
        );
      }
assert.deepEqual(failed, []);
