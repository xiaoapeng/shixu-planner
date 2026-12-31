import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const link = !!process.env.STUDIO_WHEEL_LINK;
const rank = !!process.env.STUDIO_WHEEL_RANK;
const large = !!process.env.STUDIO_WHEEL_LARGE;
const ids = [
  ..."abcdefghijklmnopqrst",
  ...Array.from(
    { length: large ? Number(process.env.STUDIO_WHEEL_ROWS || 256) - 20 : 0 },
    (_, i) => "t" + i,
  ),
];
await studio(
  (p) => {
    p.rootTasks = ids.map((id) => ({
      ...p.rootTasks[0],
      id,
      name: "任务" + id,
    }));
    p.studio = { order: ids, batches: [], fixed: [] };
  },
  async ({ page, row, btn, read, dialog, order }) => {
    if (link) await btn("连依赖").click();
    const centre = async (id) => {
      const r = await row(id)
        .locator(link ? ".studioName" : rank ? ".studioRank" : ".studioPick")
        .boundingBox();
      return [r.x + r.width / 2, r.y + r.height / 2];
    };
    const pos = await centre("d");
    const snapshot = () =>
      dialog.evaluate(
        (el, [x, y]) => ({
          hit: document.elementFromPoint(x, y)?.closest("[data-studio-task]")
            ?.dataset.studioTask,
          top: el.querySelector(".studioView").scrollTop,
          marker: el.querySelector(".studioRow.after,.studioRow.aim")?.dataset
            .studioTask,
          pressed: [...el.querySelectorAll('.studioPick[aria-pressed="true"]')]
            .map((n) => n.closest("[data-studio-task]").dataset.studioTask)
            .at(-1),
        }),
        pos,
      );
    await page.mouse.move(...(await centre("a")));
    await page.mouse.down();
    await page.mouse.move(...pos, { steps: 5 });
    const before = await snapshot();
    await page.mouse.wheel(
      0,
      large ? Number(process.env.STUDIO_WHEEL_PIXELS || 5800) : 174,
    );
    await page.waitForFunction(
      () => document.querySelector(".studioView").scrollTop > 0,
    );
    await page.evaluate(
      () =>
        new Promise((r) => {
          let i = 0;
          function frame() {
            if (++i >= 12) r();
            else requestAnimationFrame(frame);
          }
          frame();
        }),
    );
    if (process.env.STUDIO_WHEEL_NUDGE)
      await page.mouse.move(pos[0] + 1, pos[1]);
    const during = await snapshot();
    await page.mouse.up();
    const after = await snapshot();
    const final = (await order()).join("");
    console.log({ rank, link, before, during, after });
    assert.equal(before.hit, "d");
    assert.notEqual(before.hit, during.hit);
    if (rank || link) {
      const ticks = [performance.now()];
      await btn("预览更改").click();
      ticks.push(performance.now());
      await btn("确认保存").click();
      ticks.push(performance.now());
      if (link) {
        await page
          .locator(".impactActions")
          .getByRole("button", { name: "保留风险并保存", exact: true })
          .click({ timeout: 20000 });
        ticks.push(performance.now());
      }
      await dialog.waitFor({ state: "hidden", timeout: 20000 });
      ticks.push(performance.now());
      console.log(
        "elapsed ms",
        ticks.slice(1).map((n, i) => Math.round(n - ticks[i])),
      );
      const latest = await read();
      if (rank) {
        const saved = latest.data.projects[0].studio.order;
        assert.equal(saved[saved.indexOf("a") - 1], during.hit);
      }
      assert.equal(latest.data.projects[0].studio.order.join(""), final);
      if (link) {
        const targets = latest.data.projects[0].rootTasks
          .filter((t) => t.predecessors?.some((parent) => parent.id === "a"))
          .map((t) => t.id);
        console.log("linked", targets);
        assert.deepEqual(targets, [during.hit]);
      }
      assert.equal(during.marker, during.hit);
    } else {
      assert.equal((await read()).revision, 2);
      assert.equal(during.pressed, after.pressed);
      assert.equal(after.pressed, during.hit);
    }
  },
);
