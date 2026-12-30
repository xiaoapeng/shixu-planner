import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const target = "late217";
await studio(
  (p, data) => {
    data.calendar["2027-02-01"] = false;
    Object.assign(p.rootTasks[0], { owner: "p0", start: "2027-01-28" });
    p.rootTasks.push(
      ...Array.from({ length: 260 }, (_, i) => ({
        ...p.rootTasks[1],
        id: "late" + i,
        name: "排期" + i,
      })),
    );
    Object.assign(
      p.rootTasks.find((t) => t.id === target),
      {
        owner: "p2",
        start: "2027-01-29",
        days: 0.83,
        profile: [0.37, 0.46],
        predecessors: [{ id: "a", lag: 0 }],
      },
    );
  },
  async ({ page, dialog, row, btn, read }) => {
    await btn("全局").tap();
    const view = dialog.locator(".studioView"),
      wires = dialog.locator("[data-studio-edge]"),
      item = row(target),
      bar = item.locator(".studioBar");
    assert.equal(await wires.count(), 1);
    assert.equal(await bar.count(), 0);
    await item.scrollIntoViewIfNeeded();
    await bar.waitFor();
    await bar.press("Enter");
    await dialog.locator('[data-studio-day="2027-01-29"]').waitFor();
    const walk = async () => {
      await page.keyboard.press("ArrowRight");
      const state = await view.evaluate((root) => {
        const a = document.activeElement,
          box = a.getBoundingClientRect(),
          v = root.getBoundingClientRect(),
          left = root
            .querySelector(".studioLabelHead")
            .getBoundingClientRect().right,
          top = root
            .querySelector(".studioHead")
            .getBoundingClientRect().bottom,
          bottom = root
            .querySelector(".studioBalance")
            .getBoundingClientRect().top;
        return {
          row: a.closest("[data-studio-task]")?.dataset.studioTask,
          active: a.className,
          visible:
            box.x < v.right &&
            box.right > left &&
            box.top >= top - 1 &&
            box.bottom <= bottom + 1,
          scroll: root.scrollTop,
          box: [box.x, box.y, box.width, box.height],
          top,
          bottom,
        };
      });
      console.log(state);
      assert.equal(state.row, target);
      assert.ok(state.visible);
    };
    await walk();
    await walk();
    assert.equal(
      await dialog.getByLabel("批次起点").inputValue(),
      "2027-02-03",
    );
    await btn("撤销").click();
    await btn("重做").click();
    await btn("全局").click();
    assert.equal(await wires.count(), 1);
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    const saved = latest.data.projects[0].rootTasks.find(
      (t) => t.id === target,
    );
    assert.equal(saved.start, "2027-02-03");
    assert.deepEqual(saved.profile, [0.37, 0.46]);
    assert.equal(latest.revision, 3);
  },
);
