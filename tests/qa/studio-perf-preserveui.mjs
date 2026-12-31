import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const required = { name: "开发", level: 2 };
const tasks = Number(process.env.STUDIO_KEEP_TASKS || 1000);
const people = Number(process.env.STUDIO_KEEP_PEOPLE || 120);
for (const distinct of [false, true]) {
  await studio(
    (p, data) => {
      data.people = Array.from({ length: people }, (_, i) => ({
        id: "u" + i,
        name: "成员" + i,
        role: "研发",
        color: 0,
        rate: 1,
        windows: [],
        skills: [required, { name: "测试" + (distinct ? i : 0), level: 3 }],
      }));
      Object.assign(p.rootTasks[0], {
        start: "2027-01-04",
        owner: "u0",
        skills: [required],
      });
      for (let i = 4; i < tasks; i++)
        p.rootTasks.push({ ...p.rootTasks[1], id: "t" + i, name: "任务" + i });
    },
    async ({ dialog, row, read, page }) => {
      const times = [];
      for (let i = 0; i < 3; i++) {
        const owner = row("a").locator(".studioOwner");
        await owner.evaluate((el) => {
          window.keepTiming = new Promise((resolve) => {
            el.addEventListener(
              "click",
              () => {
                const start = performance.now();
                let first;
                const ob = new MutationObserver(() => {
                  const button = document.querySelector(".studioKeep");
                  if (!button) return;
                  first ??= performance.now();
                  if (button.disabled) return;
                  ob.disconnect();
                  resolve([
                    Math.round(first - start),
                    Math.round(performance.now() - first),
                  ]);
                });
                ob.observe(document.body, {
                  childList: true,
                  subtree: true,
                  attributes: true,
                  attributeFilter: ["disabled"],
                });
              },
              { once: true, capture: true },
            );
          });
        });
        await owner.click();
        await dialog.locator(".studioKeep:enabled").waitFor({ timeout: 45000 });
        assert.equal(
          await dialog.locator(".studioKeep").innerText(),
          "可保期 " + (people - 1) + " 人",
        );
        const t = await page.evaluate(() => window.keepTiming);
        times.push(t[1]);
        console.log({ distinct, i, open: t[0], filter: t[1] });
        await page.keyboard.press("Escape");
        await dialog.locator(".studioKeep").waitFor({ state: "hidden" });
      }
      assert.equal((await read()).revision, 2);
      console.log({
        tasks,
        people,
        distinct,
        median: times.sort((a, b) => a - b)[1],
      });
    },
  );
}
