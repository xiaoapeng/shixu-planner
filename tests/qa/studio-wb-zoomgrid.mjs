import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import {
  jan,
  feb,
  fri,
  sun,
  mon,
  tue,
  wed,
  marks,
  links,
  zoomProject,
} from "./studio-zoom-fixture.mjs";
await studio(zoomProject, async ({ page, dialog, row, btn, read }) => {
  const initial = await read();
  await row("a").locator(".studioName").click();
  const snap = async () => {
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        ),
    );
    return dialog.evaluate((root) => {
      const all = (s) => Array.from(root.querySelectorAll(s));
      function box(e) {
        const b = e.getBoundingClientRect();
        return {
          l: b.left,
          r: b.right,
          x: b.left + b.width / 2,
          w: b.width,
          t: e.getAttribute("title"),
        };
      }
      return {
        days: all("[data-studio-day]").map((e) => ({
          ...box(e),
          day: e.dataset.studioDay,
        })),
        phases: all(".studioPhases span").map(box),
        marks: all(".studioMarks span").map(box),
        bars: all(".studioBar span[title]").map(box),
        balance: all(".studioBalance div[title]").map(box),
        deadlines: all(".studioDeadline").map(box),
        edges: all("[data-studio-edge]").map((e) => ({
          t: e.querySelector("title").textContent,
          x: box(e.querySelector("circle")).x,
          u: box(e.querySelector("path[transform]")).x,
        })),
      };
    });
  };
  const fails = [];
  async function verify(tag) {
    const {
      days,
      phases,
      marks: labels,
      bars,
      balance,
      deadlines,
      edges,
    } = await snap();
    const dates = days.map((d) => d.day),
      index = new Map(days.map((d) => [d.day, d]));
    const has = (date) => dates.some((d) => d.slice(0, 7) === date.slice(0, 7));
    const check = (ok, ...a) => {
      if (!ok) fails.push([tag, ...a]);
    };
    check(
      index.size === dates.length && dates.join() === [...dates].sort().join(),
      "日期不连续或重复",
    );
    for (const b of [...bars, ...balance]) {
      const d = index.get(b.t.slice(0, 10));
      check(
        d &&
          Math.abs(d.x - b.x) <=
            (balance.includes(b) ? 1.6 : Math.min(5, d.w / 2)),
        "日期列偏差",
        b.t,
        d?.x,
        b.x,
      );
    }
    check(
      balance.length === days.length,
      "余量数量",
      balance.length,
      days.length,
    );
    for (const [date, n] of [
      [fri, 0.01],
      [tue, 0.01],
      [wed, 0],
    ])
      if (index.has(date))
        check(
          balance.some((b) => b.t === date + " 剩余 " + n + " 人日"),
          "余量",
          date,
          n,
        );
    for (const [start, end, name] of [
      [jan + "01", sun, "开发"],
      [mon, tue, "准入"],
      [wed, feb + "28", "验收"],
    ]) {
      const covered = days.filter((d) => d.day >= start && d.day <= end);
      if (!covered.length) continue;
      const b = phases.find((s) => s.t.startsWith(name));
      check(
        b &&
          Math.abs(b.l - covered[0].l) < 1.6 &&
          Math.abs(b.r - covered.at(-1).r) < 1.6,
        "阶段",
        name,
        b,
      );
    }
    for (const date of [sun, tue, feb + "28"])
      if (has(date)) {
        const b = deadlines.find((b) => b.t.includes(date)),
          boundary = days.filter((d) => d.day <= date).at(-1)?.r ?? days[0].l;
        check(
          b && Math.abs(b.x - boundary) < 2.1,
          "阶段截止",
          date,
          b?.x,
          boundary,
        );
      }
    for (const date of marks)
      if (has(date)) {
        const b = labels.find((b) => b.t.includes(date));
        check(b, "节点缺失", date);
        if (
          b &&
          index.has(date) &&
          !b.t.includes("\n") &&
          !b.t.includes("、") &&
          !(labels.at(-1) === b && Math.abs(b.l + 72 - days.at(-1).r) < 1.6)
        ) {
          const d = index.get(date);
          check(
            Math.min(Math.abs(b.l - d.l), Math.abs(b.r - d.r)) < 1.6,
            "节点偏移",
            date,
            b,
            d,
          );
        }
      }
    for (const [a, b, start, end] of links) {
      const e = edges.find(
          (e) => e.t.includes("任务" + a) && e.t.includes("任务" + b),
        ),
        f = index.get(start),
        t = index.get(end);
      check(
        f && t ? e && e.x >= f.l && e.x <= f.r && e.u >= t.l && e.u <= t.r : !e,
        "依赖",
        a,
        b,
        e,
      );
    }
    console.log({
      tag,
      count: dates.length,
      first: dates[0],
      last: dates.at(-1),
      cell: days[0].w,
      labels: labels.length,
      arrows: edges.length,
      errors: fails.length,
    });
  }
  for (const rest of [false, true]) {
    await dialog.getByLabel("休息日").setChecked(rest);
    for (const month of ["2027-01", "2027-02"]) {
      if ((await dialog.getByLabel("排期月份").inputValue()) !== month)
        await btn(month === "2027-01" ? "上月" : "下月").click();
      await verify(month + "-" + rest);
      await dialog
        .locator(".studioView")
        .evaluate((el) => (el.scrollLeft = el.scrollWidth));
      await verify(month + "-" + rest + "-right");
    }
  }
  assert.equal((await read()).revision, initial.revision);
  assert.ok(await btn("预览更改").isDisabled());
  assert.deepEqual(fails, []);
});
