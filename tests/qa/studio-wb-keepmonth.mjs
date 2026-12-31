import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const required = { name: "开发", level: 2 };
const tasks = Number(process.env.STUDIO_KEEP_TASKS || 1000);
const people = Number(process.env.STUDIO_KEEP_PEOPLE || 120);
const group = !!process.env.STUDIO_KEEP_GROUP;
await studio(
  (p, data) => {
    data.people = Array.from({ length: people }, (_, i) => ({
      id: "u" + i,
      name: "成员" + i,
      role: "研发",
      color: 0,
      rate: 1,
      windows: [],
      skills: [required, { name: "测试" + i, level: 3 }],
    }));
    Object.assign(p.rootTasks[0], {
      start: "2027-01-04",
      owner: "u0",
      skills: [required],
    });
    Object.assign(p.rootTasks[group ? 3 : 1], {
      owner: "u1",
      start: "2027-01-04",
    });
    for (let i = 4; i < tasks; i++)
      p.rootTasks.push({ ...p.rootTasks[2], id: "t" + i, name: "任务" + i });
    if (group) {
      p.rootTasks.push(p.rootTasks.splice(3, 1)[0]);
      for (const [i, t] of p.rootTasks.slice(0, 30).entries()) {
        Object.assign(t, {
          start: "2027-01-04",
          owner: "u" + (i ? i + 1 : 0),
          days: 0.02,
          rate: 0.02,
        });
      }
    }
  },
  async ({ btn, row, dialog, read }) => {
    if (group) {
      await row("a").locator(".studioPick").click();
      await row("t30")
        .locator(".studioPick")
        .click({ modifiers: ["Shift"] });
    } else await row("a").locator(".studioOwner").click();
    const keep = dialog.locator(".studioKeep");
    const other = btn("分给成员1");
    await dialog.locator(".studioKeep:enabled").waitFor({ timeout: 30000 });
    assert.match(await other.innerText(), /按余量改派/);
    await keep.click();
    assert.equal(await other.count(), 0);
    await dialog.evaluate((el) => {
      window.bad = [];
      const capture = () => {
        const pressed = el.querySelector(".studioKeep[aria-pressed=true]");
        const target = el.querySelector(
          'button[aria-label="分给成员1"]:enabled',
        );
        if (pressed && target && window.bad.length < 2)
          window.bad.push([pressed.innerText, target.innerText]);
      };
      new MutationObserver(capture).observe(el, {
        childList: true,
        subtree: true,
        attributes: true,
      });
    });
    await btn("上月").click();
    const hit = await other.isVisible();
    if (hit && process.env.STUDIO_KEEP_CLICK)
      await other.click({ timeout: 1200 });
    if (await keep.count())
      await dialog.locator(".studioKeep:enabled").waitFor({ timeout: 30000 });
    const bad = await dialog.evaluate(() => window.bad);
    console.log({ hit, bad });
    if (!(await keep.count()) && process.env.STUDIO_KEEP_CLICK) {
      await btn("预览更改").click();
      console.log(
        await dialog
          .locator(".studioDiff")
          .filter({ hasText: /^任务a/ })
          .innerText(),
      );
    }
    assert.equal((await read()).revision, 2);
    assert.deepEqual(bad, []);
    assert.equal(await keep.getAttribute("aria-pressed"), "true");
    assert.equal(await other.count(), 0);
  },
);
