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
const available = {
  "2027-01-27": 0.35,
  "2027-01-28": 0.59,
  [fri]: 0.01,
  [tue]: 0.01,
  [wed]: 0,
};
const work = (d) => d !== mon && ![0, 6].includes(new Date(d).getUTCDay());
const dates = (a, b) => {
  const ds = [];
  for (let d = Date.parse(a); d <= Date.parse(b); d += 86400000)
    ds.push(new Date(d).toISOString().slice(0, 10));
  return ds;
};
await studio(
  (p, data) => {
    zoomProject(p, data);
    for (const id of ["e", "f"])
      p.rootTasks.push({
        id,
        name: "附项" + id,
        start: "",
        days: 1,
        rate: 1,
        owner: "",
      });
  },
  async ({ dialog, btn, row, read, page }) => {
    const initial = await read();
    await row("e").locator(".studioRank").press("ArrowDown");
    await row("a").locator(".studioName").click();
    const input = dialog.getByLabel("批次起点"),
      ruler = dialog.locator("[data-axis-ruler]");
    await input.fill("2027-02-15");
    const rest = dialog.getByLabel("休息日");
    let state = 20270129;
    const random = (n) =>
      (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n;
    const total = Number(process.env.STUDIO_SEQUENCE_STEPS || 48);
    const counts = {};
    for (let step = 0; step < total; step++) {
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
      ][random(13)];
      counts[action] = (counts[action] ?? 0) + 1;
      if (action === "旋转")
        await page.setViewportSize({
          width: [320, 390, 540, 921, 1280, 1480][random(6)],
          height: 844,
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
        return {
          ...root.querySelector("[data-axis-ruler]").dataset,
          days: all("[data-studio-day]").map((e) => e.dataset.studioDay),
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
        links
          .filter(([, , a, b]) => inside(a) && inside(b))
          .map(([a, b]) => a + b)
          .sort(),
        tag,
      );
      assert.deepEqual(s.marks, marks.filter(inside), tag);
      const visible = dates(s.first, s.last).filter(work);
      const grid = (await rest.isChecked()) ? dates(s.first, s.last) : visible;
      const phases = [
        ["开发", "2027-01-01", "2027-01-31"],
        ["准入", "2027-02-01", "2027-02-02"],
        ["验收", "2027-02-03", "2027-02-28"],
      ].filter(([, a, b]) => a <= s.last && b >= s.first);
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
                ? "最低余量 " + (available[day] ?? 1) + " 人日"
                : "无工作日",
            ),
            tag,
          );
        }
      }
      assert.equal(await input.inputValue(), "2027-02-15", tag);
    }
    console.log({ total, counts });
    await btn("撤销").click();
    assert.ok(await btn("预览更改").isDisabled());
    assert.equal((await read()).revision, initial.revision);
  },
);
