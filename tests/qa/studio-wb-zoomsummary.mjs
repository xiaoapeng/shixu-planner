import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import {
  jan,
  fri,
  mon,
  tue,
  wed,
  marks,
  links,
  zoomProject,
} from "./studio-zoom-fixture.mjs";
const plus = (d, n) =>
  new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const open = (d) => d !== mon && ![0, 6].includes(new Date(d).getUTCDay());
const balance = new Map([
  [jan + "27", 35],
  [jan + "28", 59],
  [fri, 1],
  [tue, 1],
  [wed, 0],
]);
const checks = [];
await studio(
  (p, data) => {
    zoomProject(p, data);
    if (process.env.STUDIO_ZOOM_EXTENT) {
      const limit = process.env.STUDIO_ZOOM_EXTENT === "century";
      p.marks.push(
        {
          id: "early",
          name: "调研",
          date: limit ? "2000-01-01" : "2022-12-30",
          color: 1,
        },
        {
          id: "late",
          name: "回收",
          date: limit ? "2099-12-31" : "2033-12-31",
          color: 2,
        },
      );
    }
    if (process.env.STUDIO_ZOOM_NEGATIVE) {
      const external = data.projects[1].rootTasks[0];
      external.days = 1.1;
      external.profile[2] = 0.21;
      balance.set(wed, -1);
    }
    if (process.env.STUDIO_ZOOM_WINDOWS) {
      const person = data.people.find((p) => p.id === "p2");
      // Deliberately not chronological. Follow each external booking across
      // the weekend, a closed Monday and two consecutive capacity changes.
      person.windows = [
        { from: wed, to: wed, rate: 0.2 },
        { from: jan + "26", to: jan + "27", rate: 0.65 },
        { from: tue, to: tue, rate: 0.5 },
        { from: jan + "28", to: mon, rate: 0.31 },
      ];
      for (const [day, rate] of [
        [jan + "26", 65],
        [jan + "27", 65],
        [jan + "28", 31],
        [fri, 31],
        [tue, 50],
        [wed, 20],
      ])
        balance.set(day, (balance.get(day) ?? 100) + rate - 100);
    }
  },
  async ({ row, btn, dialog, page, read }) => {
    const initial = await read();
    await row("a").locator(".studioName").click();
    const check = (ok, ...why) => {
      if (!ok) checks.push(why);
    };
    for (const rest of [false, true]) {
      await dialog.getByLabel("休息日").setChecked(rest);
      for (const mode of ["全局", "月", "周"]) {
        await btn(mode).click();
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );
        const state = await dialog.evaluate((root) => {
          const all = (s) => Array.from(root.querySelectorAll(s));
          const box = (e) => {
            const { left: x, width: w } = e.getBoundingClientRect();
            return { x, w, t: e.getAttribute("title") };
          };
          return {
            ticks: all("[data-studio-zoom]").map(box),
            lows: all("[data-studio-balance]").map(box),
            phases: all(".studioPhases span").map(box),
            marks: all(".studioMarks span").map(box),
            edges: all("[data-studio-edge]").map((e) => {
              const a = box(e.querySelector("circle")),
                b = box(e.querySelector("path[transform]"));
              return {
                t: e.querySelector("title").textContent,
                x: a.x + a.w / 2,
                u: b.x + b.w / 2,
              };
            }),
            days: all("[data-studio-day]").length,
          };
        });
        const tag = [rest, mode],
          { ticks, lows, edges } = state;
        if (!ticks.length) {
          assert.ok(state.days > 0);
          continue;
        }
        check(ticks.length === lows.length, tag, "最低值分段数量");
        const columns = new Map();
        if (process.env.STUDIO_ZOOM_EXTENT && mode === "全局") {
          const century = process.env.STUDIO_ZOOM_EXTENT === "century";
          assert.ok(ticks.at(-1).t.includes("20" + (century ? "99" : "33")));
        }
        let prev;
        for (const [i, tick] of ticks.entries()) {
          const low = lows[i],
            [start, end] = tick.t.match(/\d{4}-\d\d-\d\d/g),
            dates = [];
          for (let d = start; d <= end; d = plus(d, 1))
            if (rest || open(d)) dates.push(d);
          if (prev) {
            let d = plus(prev, 1);
            while (!rest && !open(d)) d = plus(d, 1);
            check(d === start, tag, "相邻日期", prev, start);
          }
          prev = end;
          const w = tick.w / dates.length;
          for (const [index, d] of dates.entries())
            columns.set(d, [tick.x + index * w, tick.x + (index + 1) * w]);
          const ordered = dates
            .filter(open)
            .map((d) => [d, balance.get(d) ?? 100])
            .sort((a, b) => a[1] - b[1]);
          const expected = ordered.length
            ? ordered[0][0] +
              (ordered[0][1] < 0 ? " 最大缺口 " : " 最低余量 ") +
              Math.abs(ordered[0][1]) / 100 +
              " 人日"
            : "无工作日";
          check(
            low &&
              low.t.startsWith(start + " 至 " + end) &&
              low.t.includes(expected),
            tag,
            "最低余量",
            low?.t,
            expected,
          );
          check(
            low &&
              Math.abs(tick.x - low.x) < 1.2 &&
              Math.abs(tick.w - low.w) < 1.2,
            tag,
            "分段左右边界",
            tick,
            low,
          );
        }
        for (const d of marks)
          check(
            state.marks.some((m) => m.t.includes(d)),
            tag,
            "里程碑",
            d,
          );
        for (const phase of ["开发", "准入", "验收"])
          check(
            state.phases.some((p) => p.t.includes(phase)),
            tag,
            "阶段",
            phase,
          );
        for (const [a, b, from, to] of links) {
          const e = edges.find(
            (x) => x.t.includes("任务" + a) && x.t.includes("任务" + b),
          );
          for (const [port, date] of [
            ["x", from],
            ["u", to],
          ]) {
            const interval = columns.get(date);
            check(
              e &&
                interval &&
                interval[0] - 0.6 <= e[port] &&
                e[port] <= interval[1] + 0.6,
              tag,
              "连线",
              a,
              b,
              date,
              e?.[port],
              interval,
            );
          }
        }
        console.log({
          tag,
          ticks: ticks.length,
          columns: columns.size,
          arrows: edges.length,
          failures: checks.length,
        });
        const target = dialog.locator('[data-studio-balance="' + wed + '"]');
        await target.click();
        await dialog.locator('[data-studio-day="' + wed + '"]').waitFor();
        const expected = balance.get(wed) / 100;
        await dialog
          .locator(
            '.studioBalance [title="' + wed + " 剩余 " + expected + ' 人日"]',
          )
          .waitFor();
      }
    }
    assert.equal((await read()).revision, initial.revision);
    assert.ok(await btn("预览更改").isDisabled());
    assert.deepEqual(checks, []);
  },
);
