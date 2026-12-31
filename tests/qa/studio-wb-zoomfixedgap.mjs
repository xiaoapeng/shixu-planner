import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const from = "2027-01-29",
  to = "2027-02-03";
for (const n of [51, 52, 94]) {
  await studio(
    (p) => {
      p.from = "2027-01-04";
      const gap = Array.from({ length: n }, (_, i) => ({
        id: "fixed" + i,
        name: "固定" + i,
        owner: "p2",
        start: from,
        days: 0.04,
        rate: 0.01,
      }));
      p.rootTasks.splice(1, 0, ...gap);
      p.studio = {
        fixed: gap.map(({ id, rate }) => ({ id, rate, from, to })),
        order: p.rootTasks.map((t) => t.id),
        batches: [],
      };
    },
    async ({ row, page, btn, dialog, read, save, rebase }) => {
      page.setDefaultTimeout(10000);
      let old = await read();
      await btn("全局").click();
      await row("a").locator(".studioPick").focus();
      const active = () =>
        page.evaluate(() => {
          const a = document.activeElement,
            r = a.getBoundingClientRect();
          return [
            a.closest("[data-studio-task]")?.dataset.studioTask,
            a.className,
            a.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            ),
          ];
        });
      const selected = () =>
        dialog
          .locator(".studioPick[aria-pressed=true]")
          .evaluateAll((nodes) =>
            nodes.map(
              (e) => e.closest("[data-studio-task]").dataset.studioTask,
            ),
          );
      for (const [direction, target, ids] of [
        ["Down", "b", ["a", "b"]],
        ["Up", "a", ["a"]],
        ["Down", "b", ["a", "b"]],
      ]) {
        await page.keyboard.press("Shift+Arrow" + direction);
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        const got = await active();
        console.log(n, direction, got, await selected());
        assert.deepEqual(got, [target, "studioPick", true]);
        assert.deepEqual(await selected(), ids);
      }
      await btn("分给林晓").click();
      const next = old.data;
      next.calendar["2027-01-30"] = true;
      for (const t of next.projects[0].rootTasks.slice(1, n + 1)) t.days = 0.05;
      await save(next);
      await rebase();
      old = await read();
      await btn("撤销").click();
      assert.ok(await btn("预览更改").isDisabled());
      await btn("重做").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const after = await read();
      assert.equal(after.revision, old.revision + 1);
      const p = after.data.projects[0];
      assert.deepEqual(
        p.rootTasks
          .filter((t) => !t.id.startsWith("fixed"))
          .map((t) => [t.id, t.owner, t.start]),
        [
          ["a", "p0", ""],
          ["b", "p0", ""],
          ["c", "", ""],
          ["d", "", ""],
        ],
      );
      assert.deepEqual(p.studio.order, old.data.projects[0].studio.order);
      assert.deepEqual(p.studio.fixed, old.data.projects[0].studio.fixed);
      assert.deepEqual(
        p.rootTasks.slice(1, n + 1),
        old.data.projects[0].rootTasks.slice(1, n + 1),
      );
    },
  );
}
