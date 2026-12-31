import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const n = Number(process.env.STUDIO_WIRE_ROWS || 264);
const change = process.env.STUDIO_TARGET;
const monthEnd = !!process.env.STUDIO_TARGET_MONTHEND;
const first = monthEnd ? "2027-01-29" : "2027-01-14";
const second = monthEnd
  ? process.env.STUDIO_DIRECT
    ? "2027-02-01"
    : "2027-01-30"
  : "2027-01-15";
const i = n - 44;
const a = "r" + (i - 1),
  b = "r" + i,
  c = "r" + (i + 1);
await studio(
  (p) => {
    p.rootTasks = Array.from({ length: n }, (_, j) => ({
      id: j ? "r" + j : "a",
      name: "任务" + j,
      start: j === i - 1 ? "2027-01-13" : "",
      owner: j === i - 1 ? "p0" : [0, i, i + 1].includes(j) ? "p2" : "",
      rate: 1,
      days: 1,
      predecessors: j === i + 1 ? [{ id: a, lag: 0 }] : [],
    }));
    p.studio = {
      order: p.rootTasks.map((t) => t.id),
      batches: [["a"], [b, c]],
      fixed: [],
    };
  },
  async ({ page, dialog, row, read, save, rebase, btn }) => {
    await row("r5").locator(".studioRank").press("ArrowDown");
    await row(b).scrollIntoViewIfNeeded();
    const input = dialog.getByLabel("批次起点");
    if (process.env.STUDIO_TARGET_INNER) {
      await row(c).locator(".studioName").click();
      await input.fill("");
      await input.fill(first);
      await btn("连依赖").click();
      await btn("折叠A批").click();
      await btn("结束连线").click();
    } else {
      await btn("折叠A批").click();
      await row(b).locator(".studioName").click();
      await input.fill("");
      await input.fill(first);
    }
    await dialog.getByLabel("只看相关连线").check();
    const state = async () => ({
      summary: await dialog.locator(".studioSummary").innerText(),
      input: await dialog.getByLabel("批次起点").inputValue(),
      scroll: await dialog.locator(".studioView").evaluate((v) => v.scrollTop),
      edges: await dialog.locator("[data-studio-edge]").count(),
    });
    const initial = await state();
    assert.doesNotMatch(initial.summary, /整组\s+整组/);
    if (!process.env.STUDIO_DIRECT) {
      const d = (await read()).data;
      d.calendar["2027-01-30"] = true;
      const project = d.projects[0],
        layout = project.studio;
      if (change === "remove" || change === "move") {
        layout.order = layout.order.filter((t) => t !== b && t !== c);
        if (change === "remove") {
          project.rootTasks = project.rootTasks.filter(
            (t) => t.id !== b && t.id !== c,
          );
          layout.batches = [["a"]];
        } else {
          layout.order = layout.order.filter((t) => t !== a);
          layout.order.splice(
            Number(process.env.STUDIO_TARGET_AT || 2),
            0,
            a,
            b,
            c,
          );
        }
      }
      if (change === "reverse") {
        layout.order.splice(i, 2, c, b);
        layout.batches[1] = [c, b];
      }
      await save(d);
      if (process.env.STUDIO_TARGET_ROTATE) {
        const [width, height] =
          process.env.STUDIO_TARGET_ROTATE.split("x").map(Number);
        await page.setViewportSize({ width, height });
      }
      await rebase();
    }
    await dialog.evaluate(async () => {
      for (let n = 0; n < 4; n++)
        await new Promise((r) => requestAnimationFrame(r));
    });
    const after = await state();
    console.log({ initial, after });
    let targetVisible = true;
    if (change === "remove" || change === "move") {
      const id =
        change === "remove"
          ? "a"
          : process.env.STUDIO_TARGET_INNER && (await row(c).count())
            ? c
            : b;
      const visible = await row(id).evaluate((e) => {
        const v = e.closest(".studioView"),
          r = e.getBoundingClientRect();
        const name = e.querySelector(".studioName");
        if (!name) return false;
        const box = name.getBoundingClientRect();
        return (
          name.contains(
            document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            ),
          ) &&
          r.top >=
            v.querySelector(".studioHead").getBoundingClientRect().bottom - 1 &&
          r.bottom <=
            (v.querySelector(".studioBalance") ?? v).getBoundingClientRect()[
              v.querySelector(".studioBalance") ? "top" : "bottom"
            ] +
              1
        );
      });
      console.log({ id, visible });
      if (change === "remove") {
        for (const op of ["", "撤销", "重做"]) {
          if (op) await btn(op).click();
          assert.match(
            await dialog.locator(".studioSummary").innerText(),
            /请重新选择任务/,
          );
          assert.equal(await input.inputValue(), "");
          assert.ok(await input.isDisabled());
          assert.ok(await btn("确认落位").isDisabled());
        }
        await row("a").scrollIntoViewIfNeeded();
        await row("a").locator(".studioName").click();
        assert.ok(await input.isEnabled());
        await input.fill("2027-01-22");
      } else {
        targetVisible = visible;
        if (process.env.STUDIO_TARGET_INNER)
          assert.ok(after.summary.includes("任务" + (i + 1)));
      }
    }
    await btn("确认落位").click();
    if (change === "remove") {
      await btn("撤销").click();
      await btn("重做").click();
    }
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const p = (await read()).data.projects[0];
    if (change === "remove") {
      assert.equal(
        p.rootTasks.some((t) => t.id === b || t.id === c),
        false,
      );
      assert.equal(p.rootTasks.find((t) => t.id === "a").start, "2027-01-22");
      assert.deepEqual(p.studio.order.slice(5, 7), ["r6", "r5"]);
      return;
    }
    const starts = ["a", b, c].map(
      (id) => p.rootTasks.find((t) => t.id === id).start,
    );
    console.log({ starts });
    assert.deepEqual(
      starts,
      change === "reverse" ? ["", second, first] : ["", first, second],
    );
    assert.ok(targetVisible, "重算后应显示所选任务或所在折叠行");
  },
  "2027-01-14",
);
