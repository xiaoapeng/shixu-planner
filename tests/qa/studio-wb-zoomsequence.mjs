import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import {
  zoomProject,
  links,
  marks,
  mon,
  fri,
  tue,
  wed,
} from "./studio-zoom-fixture.mjs";
const threshold = process.env.STUDIO_SEQUENCE_THRESHOLD === "1";
const rows = threshold ? 55 : Number(process.env.STUDIO_SEQUENCE_ROWS || 6);
const resize = process.env.STUDIO_SEQUENCE_RESIZE === "1";
const interval = Number(
  process.env.STUDIO_SEQUENCE_INTERVAL || (threshold ? 7 : 0),
);
const suspend = !!process.env.STUDIO_SEQUENCE_PROJECT;
const remote = suspend || !!process.env.STUDIO_SEQUENCE_REBASE || interval > 0;
const cross = remote || !!process.env.STUDIO_SEQUENCE_YEAR;
const off = {
  "2028-01-02": true,
  "2028-01-03": false,
  "2028-01-04": false,
  "2028-01-08": true,
  ...Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => ["2028-01-" + (10 + i), false]),
  ),
};
const expectedLinks = cross
  ? [
      ["a", "b", "2027-12-31", "2028-01-02"],
      ["c", "a", "2027-12-29", "2027-12-30"],
      ["b", "d", "2028-01-02", "2028-01-05"],
    ]
  : links;
const expectedMarks = cross
  ? [
      "2027-12-31",
      "2028-01-01",
      "2028-01-02",
      "2028-01-03",
      "2028-01-05",
      "2028-01-08",
      "2028-01-15",
      "2028-01-21",
    ]
  : marks;
const manual = cross ? "2028-01-24" : "2027-02-15";
const available = cross
  ? {
      "2027-12-29": 0.35,
      "2027-12-30": 0.59,
      "2027-12-31": 0.01,
      "2028-01-02": -0.2,
      "2028-01-05": 0,
      "2028-01-08": 0.13,
    }
  : {
      "2027-01-27": 0.35,
      "2027-01-28": 0.59,
      [fri]: 0.01,
      [tue]: 0.01,
      [wed]: 0,
    };
const work = (d) =>
  (cross ? off[d] : undefined) ??
  (d !== mon && ![0, 6].includes(new Date(d).getUTCDay()));
const dates = (a, b) => {
  const ds = [];
  for (let d = Date.parse(a); d <= Date.parse(b); d += 86400000)
    ds.push(new Date(d).toISOString().slice(0, 10));
  return ds;
};
await studio(
  (p, data) => {
    zoomProject(p, data);
    if (cross) {
      p.from = "2027-12-01";
      p.to = "2028-01-31";
      data.calendar = off;
      const [a, b, c, d] = p.rootTasks;
      a.start = "2027-12-30";
      b.start = "2028-01-02";
      c.start = "2027-12-29";
      d.start = "2028-01-05";
      p.phases.forEach(
        (v, i) => (v.date = [p.from, "2028-01-01", "2028-01-05"][i]),
      );
      p.marks = expectedMarks.map((date, i) => ({
        date,
        id: "m" + i,
        name: "节点" + i,
        color: i % 3,
      }));
      const other = data.projects[1];
      other.from = p.from;
      other.to = p.to;
      const ext = other.rootTasks[0];
      ext.start = "2027-12-31";
      ext.profile = [0.4, 0.7, 0.2];
      ext.days = 1.3;
      other.rootTasks.push({
        id: "extra",
        name: "补班",
        owner: "p2",
        start: "2028-01-08",
        days: 0.87,
        rate: 0.87,
      });
    }
    for (const id of ["e", "f"])
      p.rootTasks.push({
        id,
        name: "附项" + id,
        start: "",
        days: 1,
        rate: 1,
        owner: "",
      });
    while (p.rootTasks.length < rows) {
      const n = p.rootTasks.length;
      p.rootTasks.push({ ...p.rootTasks[4], id: "f" + n, name: "复核" + n });
    }
  },
  async ({ dialog, btn, row, read, page, save, rebase }) => {
    const initial = await read();
    await row("e").locator(".studioRank").press("ArrowDown");
    await row("a").locator(".studioName").click();
    const input = dialog.getByLabel("批次起点"),
      ruler = dialog.locator("[data-axis-ruler]");
    await input.fill(manual);
    const rest = dialog.getByLabel("休息日");
    const seed = Number(process.env.STUDIO_SEQUENCE_SEED || 20270129);
    let state = seed;
    const random = (n) =>
      (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n;
    const total = Number(process.env.STUDIO_SEQUENCE_STEPS || 48);
    const counts = {};
    let restored = 0;
    let switches = 0,
      other;
    for (let step = 0; step < total; step++) {
      if (
        remote &&
        (interval
          ? step > 0 && step % interval === 0
          : step === Math.floor(total / 2))
      ) {
        const odd = ++switches % 2 === 1;
        const next = (await read()).data;
        if (suspend) {
          const refresh = () =>
            page.evaluate(() => window.dispatchEvent(new Event("focus")));
          const missing = page.getByText(/项目已更改，请返回时间轴/);
          await save({ ...next, projects: next.projects.slice(1) });
          await refresh();
          await missing.waitFor();
          assert.equal(await dialog.locator("[data-draft]").count(), 1);
          await save(next, { restoreDeleted: true });
          restored += 2;
          if (odd) {
            await refresh();
            await missing.waitFor({ state: "hidden" });
            await ruler.waitFor();
            if (await btn("核对新版本").isVisible()) {
              await btn("核对新版本").click();
              await btn("重算并核对").click();
            }
            assert.equal(await input.inputValue(), manual);
            assert.ok(await btn("撤销").isEnabled());
          }
        }
        next.calendar["2028-01-02"] = off["2028-01-02"] = !odd;
        next.calendar["2028-01-03"] = off["2028-01-03"] = odd;
        const ext = next.projects[1].rootTasks[0];
        ext.profile = odd ? [0.4, 0.17, 0.73] : [0.4, 0.7, 0.2];
        other = next.projects[1];
        expectedLinks[0][3] = expectedLinks[2][2] = odd
          ? "2028-01-03"
          : "2028-01-02";
        available["2028-01-03"] = 0.33;
        available["2028-01-05"] = odd ? -0.53 : 0;
        if (interval) {
          const member = next.people.find((person) => person.id === "p2");
          const rate = [0.35, 0.6, 0.93, 1][switches % 4];
          member.windows = [{ from: "2028-01-05", to: "2028-01-08", rate }];
          available["2028-01-05"] = Number(
            (rate - (odd ? 1.53 : 1)).toFixed(2),
          );
          available["2028-01-06"] = available["2028-01-07"] = rate;
          available["2028-01-08"] = Number((rate - 0.87).toFixed(2));
          const updated = next.projects[0].marks.at(-1);
          updated.date = odd ? "2028-01-22" : "2028-01-21";
          expectedMarks[expectedMarks.length - 1] = updated.date;
        }
        if (threshold) {
          const p = next.projects[0];
          // Force actual transitions between rendered and virtual rows.
          if (odd)
            p.rootTasks.push({
              ...p.rootTasks[4],
              id: "row" + switches,
              name: "增项" + switches,
            });
          else assert.equal(p.rootTasks.pop().id, "row" + (switches - 1));
        }
        await save(next);
        await rebase();
        await btn("全局").click();
        if (threshold) {
          assert.equal(await input.inputValue(), manual);
          assert.equal(
            await dialog.locator("[data-studio-task]").count(),
            rows + Number(odd),
          );
          assert.equal(
            (await dialog.locator(".studioPlaceholder").count()) > 0,
            odd,
          );
        }
      }
      const action = [
        "日",
        "周",
        "月",
        "全局",
        "休息日",
        "ArrowLeft",
        "ArrowRight",
        "Shift+ArrowLeft",
        "Shift+ArrowRight",
        "-",
        "+",
        "旋转",
        "下钻",
        "纵滚",
      ][random(rows > 6 ? 14 : 13)];
      counts[action] = (counts[action] ?? 0) + 1;
      if (action === "纵滚") {
        await dialog.locator(".studioView").evaluate(
          (v, y) => {
            v.scrollTop = y;
          },
          random(rows) * 58,
        );
      } else if (action === "旋转")
        await page.setViewportSize({
          width: resize
            ? [
                320, 375, 519, 520, 568, 680, 681, 844, 920, 921, 970, 971,
                1280,
              ][random(13)]
            : [320, 390, 540, 921, 1280, 1480][random(6)],
          height: resize ? [320, 390, 465, 466, 529, 530, 844][random(7)] : 844,
        });
      else if (action === "休息日") {
        if (await rest.isEnabled()) await rest.click();
      } else if (action === "下钻") {
        const lows = dialog.locator("[data-studio-balance]");
        const n = await lows.count();
        if (n) await lows.nth(random(n)).press("Enter");
        else await btn("全局").click();
      } else if (["日", "周", "月", "全局"].includes(action))
        await btn(action).click();
      else await ruler.press(action);
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const s = await dialog.evaluate((root) => {
        const all = (sel) => [...root.querySelectorAll(sel)];
        const columns = all("[data-studio-day],[data-studio-zoom]");
        const balances = all(
          ".studioBalance > div[title],[data-studio-balance]",
        );
        let drift = 0;
        if (columns.length === balances.length) {
          for (const [i, column] of columns.entries()) {
            const a = column.getBoundingClientRect();
            const b = balances[i].getBoundingClientRect();
            drift = Math.max(
              drift,
              Math.abs(a.left - b.left),
              Math.abs(a.right - b.right),
            );
          }
        }
        return {
          geometry: {
            columns: columns.length,
            balances: balances.length,
            drift,
          },
          ...root.querySelector("[data-axis-ruler]").dataset,
          days: all("[data-studio-day]").map((e) => e.dataset.studioDay),
          ports: all("[data-studio-edge]").map((edge) => {
            const zero = root
              .querySelector("[data-axis-ruler]")
              .getBoundingClientRect().x;
            const from = edge.querySelector("circle").getBoundingClientRect();
            const to = edge.querySelector("path[transform]").getScreenCTM();
            return [
              edge
                .querySelector("title")
                .textContent.match(/任务[a-d]/g)
                .map((v) => v.slice(-1))
                .join(""),
              from.x + from.width / 2 - zero,
              to.e - zero,
            ];
          }),
          edges: all("[data-studio-edge] title")
            .map((e) =>
              e.textContent
                .match(/任务[a-d]/g)
                .map((v) => v.slice(-1))
                .join(""),
            )
            .sort(),
          bands: all(".studioPhases span")
            .filter((e) => e.querySelector("button"))
            .map((e) => {
              const r = e.getBoundingClientRect();
              const x = root
                .querySelector("[data-axis-ruler]")
                .getBoundingClientRect().x;
              return {
                names: e.title.split("\n").map((t) => t.split(" · ")[0]),
                left: r.left - x,
                right: r.right - x,
              };
            }),
          marks: all(".studioMarks span").flatMap((e) =>
            e.title.split("\n").map((m) => m.slice(-10)),
          ),
          lows: all("[data-studio-balance]").map((b) => [
            b.dataset.studioBalance,
            b.title,
          ]),
          balance: all(".studioBalance div[title]").map((e) => e.title),
        };
      });
      const tag = JSON.stringify({
        step,
        action,
        first: s.first,
        last: s.last,
      });
      const inside = (d) => d >= s.first && d <= s.last;
      assert.deepEqual(
        s.edges,
        expectedLinks
          .filter(([, , a, b]) => inside(a) && inside(b))
          .map(([a, b]) => a + b)
          .sort(),
        tag,
      );
      assert.equal(s.geometry.columns, s.geometry.balances, tag);
      assert.ok(s.geometry.drift <= 1, tag + JSON.stringify(s.geometry));
      assert.deepEqual(s.marks, expectedMarks.filter(inside), tag);
      const visible = dates(s.first, s.last).filter(work);
      const grid = (await rest.isChecked()) ? dates(s.first, s.last) : visible;
      // Read actual SVG screen positions, independently of path routing.
      for (const [key, from, to] of s.ports) {
        const [, , source, target] = expectedLinks.find(
          ([a, b]) => a + b === key,
        );
        for (const [day, pixel] of [
          [source, from],
          [target, to],
        ]) {
          const column = grid.indexOf(day);
          const cell = Number(s.cell);
          const left = column * cell;
          assert.ok(
            column >= 0 && pixel >= left - 0.5 && pixel <= left + cell + 0.5,
            tag + JSON.stringify({ key, day, column, pixel, cell }),
          );
        }
      }
      const phases = (
        cross
          ? [
              ["开发", "2027-12-01", "2027-12-31"],
              ["准入", "2028-01-01", "2028-01-04"],
              ["验收", "2028-01-05", "2028-01-31"],
            ]
          : [
              ["开发", "2027-01-01", "2027-01-31"],
              ["准入", "2027-02-01", "2027-02-02"],
              ["验收", "2027-02-03", "2027-02-28"],
            ]
      ).filter(([, a, b]) => a <= s.last && b >= s.first);
      assert.deepEqual(
        s.bands.flatMap((b) => b.names),
        phases.map((p) => p[0]),
        tag,
      );
      for (const band of s.bands) {
        const match = phases.filter(([name]) => band.names.includes(name));
        const start = match[0][1],
          end = match.at(-1)[2];
        const left = grid.filter((d) => d < start).length * Number(s.cell),
          right = grid.filter((d) => d <= end).length * Number(s.cell);
        assert.ok(
          Math.abs(band.left - left) < 1.6 &&
            Math.abs(band.right - right) < 1.6,
          tag + JSON.stringify({ band, left, right }),
        );
      }
      if (s.days.length) {
        assert.deepEqual(s.days, grid, tag);
        assert.deepEqual(
          s.balance,
          s.days.map(
            (d) => d + " 剩余 " + (work(d) ? (available[d] ?? 1) : 0) + " 人日",
          ),
          tag,
        );
      } else {
        assert.ok(s.lows.length, tag);
        for (const [day, title] of s.lows) {
          const [a, b] = title.match(/\d{4}-\d\d-\d\d/g);
          const values = dates(a, b)
            .filter(work)
            .sort((x, y) => (available[x] ?? 1) - (available[y] ?? 1));
          assert.equal(day, values[0] ?? a, tag);
          assert.ok(
            title.includes(
              values.length
                ? ((available[day] ?? 1) < 0 ? "最大缺口 " : "最低余量 ") +
                    Math.abs(available[day] ?? 1) +
                    " 人日"
                : "无工作日",
            ),
            tag,
          );
        }
      }
      assert.equal(await input.inputValue(), manual, tag);
    }
    console.log({ seed, total, rows, counts, switches, restored });
    await btn("撤销").click();
    assert.ok(await btn("预览更改").isDisabled());
    assert.equal(
      (await read()).revision,
      initial.revision + switches + restored,
    );
    if (switches) {
      await btn("重做").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, initial.revision + switches + restored + 1);
      assert.deepEqual(latest.data.projects[1], other);
      const p = latest.data.projects[0];
      if (threshold) {
        assert.equal(p.rootTasks.length, rows + (switches % 2));
        assert.equal(p.studio.order.length, p.rootTasks.length);
        if (switches % 2) assert.equal(p.studio.order.at(-1), "row" + switches);
      }
      assert.deepEqual(p.studio.order.slice(0, 6), [..."cabdfe"]);
      assert.equal(p.rootTasks[0].start, "2027-12-30");
    }
  },
);
