import { mock } from "node:test";
import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const first = process.env.STUDIO_GHOST_MONDAY || "2027-01-25";
const base = Date.parse(first + "T00:00:00Z");
assert.equal(new Date(base).getUTCDay(), 1);
const relative = (offset) =>
  new Date(base + offset * 86400000).toISOString().slice(0, 10);
const wed = relative(2),
  fri = relative(4),
  mon = relative(7),
  tue = relative(8);
process.env.WB_MOBILE = "1";
const saved = [];
const cross = !!process.env.STUDIO_GHOST_MIDNIGHT;
const midnight = Date.parse(relative(1) + "T00:00:00+08:00");
const when = process.env.STUDIO_GHOST_REMOTE || "placed";
assert.ok(["drag", "join", "zoom", "released", "placed"].includes(when));
if (!process.env.WB_ENGINE || process.env.WB_ENGINE === "chromium")
  for (const remote of [false, true]) {
    if (cross) mock.timers.enable({ apis: ["Date"], now: midnight - 5000 });
    try {
      await studio(
        (p, data) => {
          p.from = first;
          p.to = wed;
          Object.assign(p.rootTasks[0], { owner: "p2", days: 0.45 });
          Object.assign(p.rootTasks[1], { owner: "p2", days: 0.35 });
          Object.assign(p.rootTasks[2], { owner: "p0", start: first });
          p.studio = {
            order: [..."abcd"],
            batches: [["a", "b"], ["c"]],
            fixed: [],
          };
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            studio: undefined,
            rootTasks: [
              {
                ...p.rootTasks[3],
                id: "ext",
                owner: "p2",
                start: fri,
                days: 0.61,
                rate: 0.61,
              },
            ],
          });
          if (!remote) data.calendar[mon] = false;
        },
        async ({
          page,
          dialog,
          btn,
          row,
          read,
          save,
          rebase,
          order,
          openStudio,
        }) => {
          if (cross) await page.clock.setFixedTime(new Date(Date.now()));
          await page.setViewportSize({ width: 540, height: 844 });
          await row("c").locator(".studioRank").press("ArrowDown");
          await row("a").locator(".studioName").click();
          const start = dialog.getByLabel("批次起点");
          await start.fill(fri);
          await btn("全局").tap();
          const r = await row("c").locator(".studioBar").boundingBox();
          const y = r.y + r.height / 2;
          const pt = async (day, id) => {
            const d = await dialog
              .locator('[data-studio-day="' + day + '"]')
              .boundingBox({ timeout: 2500 });
            return { x: d.x + d.width / 2, y, id };
          };
          const from = await pt(first, 1),
            to = await pt(fri, 1),
            other = await pt(wed, 2);
          const cdp = await page.context().newCDPSession(page);
          const send = async (phase, ...touchPoints) => {
            await cdp.send("Input.dispatchTouchEvent", {
              type: "touch" + phase,
              touchPoints,
            });
            await page.evaluate(
              () =>
                new Promise((r) =>
                  requestAnimationFrame(() => requestAnimationFrame(r)),
                ),
            );
          };
          const state = () =>
            dialog
              .locator("[data-axis-ruler]")
              .evaluate((e) => ({ ...e.dataset }));
          const change = async (phase) => {
            if (!remote || phase !== when) return;
            const d = (await read()).data;
            d.calendar[mon] = false;
            await save(d);
            if (cross) {
              mock.timers.setTime(midnight + 5000);
              await page.clock.setFixedTime(new Date(Date.now()));
            }
            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            await btn("核对新版本").waitFor();
          };
          const before = await state();
          await send("Start", from);
          await send("Move", to);
          await change("drag");
          await send("Start", to, other);
          await change("join");
          await send("Move", to, { ...other, x: other.x - (to.x - other.x) });
          const zoom = await state();
          await change("zoom");
          await send("Move", to, other);
          await send("End");
          const final = await state();
          await change("released");
          if (remote && when !== "placed") {
            await rebase();
            await row("a").locator(".studioName").click();
          }
          console.log({
            remote,
            before,
            zoom,
            final,
            requested: await start.inputValue(),
          });
          if (!remote || when === "placed" || when === "released") {
            assert.deepEqual(final, before);
            assert.ok(+zoom.cell > +before.cell);
          }
          assert.equal(await start.inputValue(), fri);
          await btn("确认落位").click();
          if (remote && when === "placed") {
            await change("placed");
            await rebase();
          }
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const latest = await read();
          const p = latest.data.projects[0];
          const [a, b, c] = p.rootTasks;
          console.log({
            remote,
            starts: [a.start, b.start, c.start],
            curve: schedule(a, latest.data.calendar).slots,
            order: await order(),
          });
          assert.equal(latest.revision, remote ? 4 : 3);
          assert.deepEqual(await order(), [..."abdc"]);
          assert.deepEqual([a.start, b.start, c.start], [fri, tue, first]);
          assert.deepEqual(
            schedule(a, latest.data.calendar).slots.map((s) => [s.day, s.load]),
            [
              [fri, 0.39],
              [tue, 0.06],
            ],
          );
          saved.push([a, b, c, p.studio]);
        },
        first,
      );
    } finally {
      if (cross) mock.timers.reset();
    }
  }
assert.deepEqual(saved[0], saved[1]);
