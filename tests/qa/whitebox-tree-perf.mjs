import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
const count = Number(process.argv[2] || 50),
  repeat = Number(process.argv[3] || 6);
const native = process.argv[4] === "native";
assert.ok(Number.isInteger(count) && count > 0 && count <= 2500);
assert.ok(Number.isInteger(repeat) && repeat > 0);
const median = (values) => {
  const a = [...values].sort((a, b) => a - b);
  return +(
    (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) /
    2
  ).toFixed(1);
};
await withGroup(async ({ page, group, url, seed, read }) => {
  const data = sample(),
    [project] = data.projects;
  data.projects = [project];
  data.calendar = {};
  project.features = [];
  project.rootTasks = Array.from({ length: count }, (_, i) => ({
    id: "t" + i,
    name: "测试项目" + i,
    owner: "",
    days: 1,
    start: "",
    rate: 1,
    description:
      "核对合成样例，注明项目范围和交付日期，跟踪问题和反馈，确认验收记录。" +
      i,
  }));
  await seed(data);
  const selector = '[data-tree-id="t0"] .childName';
  page.setDefaultTimeout(30000);
  await page.goto(
    url +
      "/?" +
      new URLSearchParams({ group, project: project.id, view: "tree" }),
  );
  const row = page.locator(selector).first();
  await row.waitFor();
  const baseline = await page.evaluate(
    async ({ selector, native }) => {
      await document.fonts.ready;
      const tick = () =>
        new Promise((resolve) => requestAnimationFrame(resolve));
      const panel = document.querySelector(".scroll");
      const gaps = [];
      for (let trial = 0; trial < 2; trial++) {
        panel.scrollTop = 0;
        await tick();
        let previous = performance.now();
        for (let i = 1; i <= 40; i++) {
          panel.scrollTop = i * 32;
          await tick();
          const now = performance.now();
          gaps.push(now - previous);
          previous = now;
        }
      }
      panel.scrollTop = 0;
      const dom = document.querySelectorAll("*").length;
      window.samples = [];
      function start(type) {
        const t = performance.now();
        requestAnimationFrame(() =>
          requestAnimationFrame(() =>
            window.samples.push({ type, ms: performance.now() - t }),
          ),
        );
      }
      if (native) {
        const d = document.createElement("dialog");
        d.id = "comparison";
        d.innerHTML = "<button>返回</button>";
        document.body.append(d);
        window.toggleComparison = async (type) => {
          await tick();
          start(type);
          if (type === "open") d.showModal();
          else d.close();
        };
      } else {
        window.addEventListener(
          "click",
          (e) => {
            if (e.target.closest(selector)) start("open");
          },
          true,
        );
        window.addEventListener(
          "keydown",
          (e) => {
            if (
              e.key === "Escape" &&
              document.querySelector("dialog.planner[open]")
            )
              start("close");
          },
          true,
        );
      }
      await tick();
      await tick();
      return { dom, gaps };
    },
    { selector, native },
  );
  const dialog = page.locator(native ? "#comparison" : "dialog.planner");
  for (let i = 0; i <= repeat; i++) {
    for (const type of ["open", "close"]) {
      if (native)
        await page.evaluate((type) => window.toggleComparison(type), type);
      else if (type === "open") await row.click();
      else await page.keyboard.press("Escape");
      await dialog.waitFor({ state: type === "open" ? "visible" : "hidden" });
      await page.waitForFunction(
        (n) => window.samples.length >= n,
        i * 2 + (type === "open" ? 1 : 2),
      );
      await page.waitForTimeout(100);
    }
  }
  const samples = await page.evaluate(() => window.samples.slice(2));
  assert.equal(samples.length, repeat * 2);
  assert.equal((await read()).revision, 2);
  const times = (type) =>
    samples.filter((x) => x.type === type).map((x) => x.ms);
  const browser = page.context().browser();
  console.log(
    JSON.stringify({
      engine: browser.browserType().name(),
      version: browser.version(),
      count,
      native,
      repeat,
      dom: baseline.dom,
      scrollMedianMs: median(baseline.gaps),
      over35ms: baseline.gaps.filter((n) => n > 35).length,
      openMedianMs: median(times("open")),
      closeMedianMs: median(times("close")),
      samples,
    }),
  );
});
