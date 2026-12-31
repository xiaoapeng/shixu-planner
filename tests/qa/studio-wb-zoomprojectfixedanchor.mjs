import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const inner = !!process.env.STUDIO_FIXED_INNER;
const exact = !!process.env.STUDIO_FIXED_EXACT;
const results = [];
for (const branch of ["plain", "escape", "apply", "direct"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[1].owner = "p0";
      for (let i = 4; i < Number(process.env.STUDIO_FIXED_ROWS || 35); i++)
        p.rootTasks.push({ ...p.rootTasks[0], id: "x" + i, name: "任务" + i });
      p.studio = {
        order: p.rootTasks.map((t) => t.id),
        batches: [["b"]],
        fixed: [],
      };
      if (exact) {
        p.studio.order.splice(1, 1);
        p.studio.order.splice(-5, 0, "b");
      }
      if (inner) {
        p.rootTasks[2].owner = "p0";
        p.studio.batches = [["b", "c"]];
        const order = p.studio.order.filter((id) => id !== "c");
        order.splice(order.indexOf("b") + 1, 0, "c");
        p.studio.order = order;
      }
      data.projects.push({
        ...p,
        id: "q",
        studio: undefined,
        name: "其他",
        rootTasks: [{ ...p.rootTasks[0], id: "ext" }],
      });
    },
    async ({ page, read, save, row, btn, dialog, rebase }) => {
      const settle = () =>
        page.evaluate(
          () =>
            new Promise((done) =>
              requestAnimationFrame(() => requestAnimationFrame(() => done())),
            ),
        );
      const state = () =>
        dialog.evaluate((el) => {
          const view = el.querySelector(".studioView"),
            chosen = el.querySelector('.studioName[aria-current="true"]');
          const r = chosen.getBoundingClientRect(),
            box = view.getBoundingClientRect(),
            head = view
              .querySelector(".studioHead")
              .getBoundingClientRect().bottom;
          const bottom =
            view.querySelector(".studioBalance")?.getBoundingClientRect().top ??
            box.bottom;
          return {
            row: chosen.closest("[data-studio-task]").dataset.studioTask,
            top: r.top,
            bottom,
            scroll: view.scrollTop,
            focus:
              document.activeElement.tagName +
              "." +
              document.activeElement.className,
            // WebKit rounds native scroll offsets to pixels, even when the bottom
            // of a fixed bar has a fractional coordinate.
            visible:
              r.top >= head - 0.5 &&
              r.bottom <= bottom + 0.5 &&
              [r.top + 3, r.bottom - 3].every((y) =>
                chosen.contains(
                  document.elementFromPoint(r.left + r.width / 2, y),
                ),
              ),
          };
        });
      await row("b").evaluate((r) => r.scrollIntoView({ block: "center" }));
      await settle();
      await row(inner ? "c" : "b")
        .locator(".studioName")
        .click();
      if (inner) {
        await btn("连依赖").click();
        await btn("折叠A批").click();
        await btn("结束连线").click();
        if (branch !== "plain") {
          await btn("管理批次").click();
          assert.equal(await btn("将本项设为固定投入").count(), 0);
          await btn(
            "展开选任务",
            dialog.locator(".studioPanel.manage"),
          ).click();
          await row("c").locator(".studioName").click();
        }
      }
      const field = dialog.getByLabel("每工作日投入（人日）");
      if (branch !== "plain") {
        await btn(inner ? "管理批次" : "单项操作").click();
        await btn("将本项设为固定投入").click();
        await dialog.getByLabel("固定开始日期").fill("2027-01-29");
        await dialog.getByLabel("固定结束日期").fill("2027-02-03");
        await field.fill("0.23");
      }
      const orig = (await read()).data;
      if (branch !== "direct") {
        const reduced = structuredClone(orig);
        reduced.projects.shift();
        await save(reduced);
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.getByText(/项目已更改，请返回时间轴/).waitFor();
        await save(orig, { restoreDeleted: true });
      }
      const next = structuredClone(orig);
      const layout = next.projects[0].studio;
      if (!exact)
        layout.order = layout.order
          .filter((id) => id !== "b" && (!inner || id !== "c"))
          .concat(inner ? ["b", "c"] : ["b"]);
      if (exact) {
        if (branch !== "direct") {
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await row("a").waitFor();
        }
      } else {
        await save(next);
        await rebase();
      }
      await settle();
      if (branch !== "plain") {
        assert.equal(await field.inputValue(), "0.23");
        if (branch === "apply") await btn("应用固定投入").click();
        else await page.keyboard.press("Escape");
        await field.waitFor({ state: "hidden" });
      }
      await settle();
      const latest = await read(),
        end = await state();
      assert.deepEqual(latest.data, next);
      assert.equal(
        latest.revision,
        (branch === "direct" ? 3 : 5) - (exact ? 1 : 0),
      );
      console.log(JSON.stringify({ branch, rev: latest.revision, ...end }));
      assert.equal(end.row, inner && branch !== "plain" ? "c" : "b");
      if (inner && branch === "apply") {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const final = await read(),
          p = final.data.projects[0];
        assert.equal(final.revision, latest.revision + 1);
        assert.deepEqual(p.studio.fixed, [
          { id: "c", from: "2027-01-29", to: "2027-02-03", rate: 0.23 },
        ]);
        assert.deepEqual(p.studio.batches, []);
        assert.equal(p.rootTasks[1].start, "");
        assert.equal(p.rootTasks[2].days, 0.92);
      }
      results.push(
        end.visible &&
          ((exact && branch === "direct") || end.focus === "BUTTON.studioName"),
      );
    },
  );
assert.ok(results.every(Boolean));
