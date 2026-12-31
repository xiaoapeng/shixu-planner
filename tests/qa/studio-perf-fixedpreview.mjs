// Run in an isolated copy with a matching portable build, as for studio-wb-fixedentry.
// This uses the existing in-memory, loopback-only white-box fixture.
// Timing is reported, not asserted. All calendar, effort and state checks are assertions.
import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { add, work } from "../../src/domain/calendar.ts";
import { schedule } from "../../src/domain/plan.ts";
import { refreshStudioCalendar } from "../../src/domain/studioCalendar.ts";
import { run } from "../../src/ui/studio/draft.ts";

const from = "2027-01-04",
  to = "2027-01-29",
  extra = "2027-01-09";
const dates = Array.from({ length: 3652 }, (_, i) => add("2027-01-01", i));
const weekday = (d) => ![0, 6].includes(new Date(d + "T00:00:00Z").getUTCDay());
const expected = (changed) =>
  dates.filter(
    (d) => d >= from && d <= to && (weekday(d) || (changed && d === extra)),
  );

const windows = Number(process.env.STUDIO_FIXED_WINDOWS || 1);
assert.ok(Number.isInteger(windows) && windows >= 1 && windows <= 100);
const weekdays = dates.filter(weekday).filter((day) => day >= from);
function reservation(i) {
  const start = i % windows;
  return weekdays.slice(start, start + 5);
}
function verifyPlan(data, changed) {
  const p = data.projects[0];
  const days = expected(changed);
  assert.equal(days.length, changed ? 21 : 20);
  assert.deepEqual(
    dates.filter((d) => work(d, data.calendar)),
    dates.filter((d) => weekday(d) || (changed && d === extra)),
  );
  assert.equal(p.studio.fixed.length, 100);
  assert.equal(p.rootTasks[0].owner, "");
  assert.equal(p.rootTasks[0].start, "");
  for (const [i, task] of p.rootTasks.slice(1).entries()) {
    const slots = schedule(task, data.calendar).slots;
    assert.deepEqual(
      slots.map((s) => s.day),
      changed && reservation(i)[0] <= extra && reservation(i)[4] >= extra
        ? [...reservation(i), extra].sort()
        : reservation(i),
    );
    assert.ok(slots.every((s) => s.load === 0.01));
  }
  // Count the real fix command in a separate Node pass. No proxy in UI timing.
  function probe(end) {
    let scans = 0;
    const calendar = new Proxy(data.calendar, {
      ownKeys(obj) {
        scans++;
        return Reflect.ownKeys(obj);
      },
    });
    const apply = () =>
      run({ ...data, calendar }, p.id, "2026-12-30", {
        kind: "fix",
        id: "a",
        owner: "p2",
        from,
        to: end,
        rate: 0.24,
      });
    if (!end) assert.throws(apply, /固定投入的起止日期/);
    else {
      const task = apply().projects[0].rootTasks[0];
      const slots = schedule(task, data.calendar).slots;
      assert.deepEqual(
        slots.map((s) => s.day),
        days,
      );
      assert.ok(slots.every((s) => s.load === 0.24));
      assert.equal(task.days, changed ? 5.04 : 4.8);
    }
    return scans;
  }
  return { valid: probe(to), emptyDate: probe("") };
}

const compared = [];
for (const count of [0, 3652]) {
  await studio(
    (p, data) => {
      p.from = from;
      const ids = ["a", ...Array.from({ length: 100 }, (_, i) => "r" + i)];
      p.rootTasks = ids.map((id, i) => ({
        id,
        name: "执行" + i,
        owner: i ? "p1" : "",
        start: i ? reservation(i - 1)[0] : "",
        days: i ? 0.05 : 1,
        rate: i ? 0.01 : 1,
      }));
      p.studio = {
        order: ids,
        batches: [],
        fixed: ids
          .slice(1)
          .map((id, i) => ({
            id,
            from: reservation(i)[0],
            to: reservation(i)[4],
            rate: 0.01,
          })),
      };
      for (const d of dates.slice(0, count)) data.calendar[d] = weekday(d);
    },
    async ({ page, read, save, row }) => {
      const initial = await read();
      assert.equal(Object.keys(initial.data.calendar).length, count);
      const scans = verifyPlan(initial.data, false);
      await row("a").locator(".studioPick").click();
      await page
        .locator(".studioPanel button")
        .filter({ hasText: /^设为固定投入$/ })
        .click();
      await page.locator(".studioForm select").selectOption("p2");

      const result = await page.evaluate(async () => {
        const form = document.querySelector(".studioForm");
        const rate = form.querySelector('input[inputmode="decimal"]');
        const end = form.querySelectorAll('input[type="date"]')[1];
        const apply = form.querySelector('button[type="submit"]');
        const set = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set;
        const settle = () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          );
        // Event dispatch, microtask and sync layout only. Exclude the two-frame gap.
        async function edit(el, value, valid) {
          const t = performance.now();
          set.call(el, value);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          await Promise.resolve();
          void apply.offsetHeight;
          const ms = performance.now() - t;
          await settle();
          if (apply.disabled === valid)
            throw Error("unexpected validity " + value);
          return ms;
        }
        await settle();
        const invalidRate = [],
          validRate = [],
          validDate = [],
          invalidDate = [];
        for (let i = 0; i < 2; i++) {
          for (const x of ["", "0", "0."])
            invalidRate.push(await edit(rate, x, false));
          for (const x of ["0.2", "0.23"])
            validRate.push(await edit(rate, x, true));
          for (const x of ["2027-01-28", "2027-01-29"])
            validDate.push(await edit(end, x, true));
          for (const x of ["", "2027-01-03"])
            invalidDate.push(await edit(end, x, false));
          await edit(end, "2027-01-30", true);
        }
        // Count adjacency-list insertion for one untouched leaf, outside timings.
        async function countGraph(el, value, valid) {
          const original = Map.prototype.set;
          let n = 0;
          Map.prototype.set = function (key, value) {
            if (key === "+r99" && Array.isArray(value)) n++;
            return original.call(this, key, value);
          };
          try {
            await edit(el, value, valid);
          } finally {
            Map.prototype.set = original;
          }
          return n;
        }
        const graphs = {
          invalidRate: await countGraph(rate, "1.23", false),
          validRate: await countGraph(rate, "0.24", true),
          sameNumber: await countGraph(rate, ".24", true),
          validDate: await countGraph(end, "2027-01-29", true),
          invalidDate: await countGraph(end, "2027-01-03", false),
          emptyDate: await countGraph(end, "", false),
          recovered: await countGraph(end, "2027-01-29", true),
        };
        return {
          invalidRate,
          validRate,
          validDate,
          invalidDate,
          graphs,
          text: form.innerText,
        };
      });
      assert.match(result.text, /20 个工作日 × 0\.24 = 4\.8 人日/);
      assert.equal((await read()).revision, initial.revision);
      const next = structuredClone(initial.data);
      next.calendar[extra] = true;
      refreshStudioCalendar(initial.data, next);
      await save(next);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page
        .locator(".studioShell button")
        .filter({ hasText: /^核对新版本$/ })
        .first()
        .click();
      const button = page
        .locator(".studioPanel button")
        .filter({ hasText: /^重算并核对$/ });
      const review = await button.evaluate(async (b) => {
        const t = performance.now();
        b.click();
        await Promise.resolve();
        void document.querySelector(".studioShell").offsetHeight;
        const ms = performance.now() - t;
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
        const form = document.querySelector(".studioForm");
        return {
          ms,
          text: form.innerText,
          owner: form.querySelector("select").value,
          dates: [...form.querySelectorAll('input[type="date"]')].map(
            (el) => el.value,
          ),
        };
      });
      assert.deepEqual(review.dates, [from, to]);
      assert.equal(review.owner, "p2");
      assert.match(review.text, /21 个工作日 × 0\.24 = 5\.04 人日/);
      const final = await read();
      assert.equal(final.revision, initial.revision + 1);
      verifyPlan(final.data, true);
      const { text, ...metrics } = result;
      compared.push([text, review.text]);
      console.log(
        JSON.stringify({
          windows,
          count,
          scans,
          ...metrics,
          rebaseMs: review.ms,
        }),
      );
    },
  );
}
assert.deepEqual(compared[0], compared[1]);
console.log(
  "Both previews, complete date lists, daily loads and versions verified.",
);
