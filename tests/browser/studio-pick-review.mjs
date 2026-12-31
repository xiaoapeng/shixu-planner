import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

for (const mobile of [true, false]) {
  process.env.WB_MOBILE = mobile ? "1" : "0";
  await studio(
    (project, data) => {
      data.people[0].name = "林晓";
      data.people[1].name = "林\u200b晓";
      project.rootTasks[1].name = project.rootTasks[2].name = "系统回归测试";
      project.rootTasks[2].days = 0.5;
      for (const id of ["e", "f", "g"]) {
        project.rootTasks.push({
          ...project.rootTasks[0],
          id,
          name: "交付" + id,
        });
      }
    },
    async ({ page, dialog, row, read, btn }) => {
      const pick = (id) => row(id).locator(".studioPick");
      const panel = dialog.locator(".studioAssign");
      const search = panel.getByRole("searchbox");
      const names = panel.getByRole("list", { name: "已选任务" });
      const selected = () =>
        dialog
          .locator('.studioRow:has(.studioPick[aria-pressed="true"])')
          .evaluateAll((rows) => rows.map((r) => r.dataset.studioTask));
      const checkPair = async () => {
        assert.deepEqual(await selected(), ["b", "c"]);
        assert.equal(
          await panel.locator(".studioAssignSummary strong").innerText(),
          "2 项 · 1.5 人日",
        );
        if (!(await names.isVisible())) await btn("查看任务").click();
        const items = await names.getByRole("listitem").allInnerTexts();
        assert.equal(items.length, 2);
        assert.match(items[0], /系统回归测试 · 编号 b/);
        assert.match(items[1], /系统回归测试 · 编号 c/);
        assert.equal(
          await panel.evaluate((el) => el.scrollWidth <= el.clientWidth),
          true,
        );
      };
      const modifier = process.platform === "darwin" ? "Meta" : "Control";
      const toggle = (id) =>
        mobile ? pick(id).tap() : pick(id).click({ modifiers: [modifier] });
      if (mobile) await pick("b").tap();
      else await pick("b").click();
      for (const typed of ["林晓", "林\u200b晓"]) {
        await search.fill(typed);
        const rows = panel.locator(".studioAssignRow");
        assert.equal(await rows.count(), 2);
        assert.match(await rows.first().getAttribute("aria-label"), /编号 p0/);
        assert.match(await rows.last().getAttribute("aria-label"), /编号 p1/);
      }
      await search.fill("p1");
      assert.equal(await panel.locator(".studioAssignRow").count(), 1);
      await search.fill("周宁");
      await toggle("c");
      await checkPair();
      await toggle("b");
      assert.deepEqual(await selected(), ["c"]);
      assert.match(await panel.innerText(), /系统回归测试 · 编号 c/);
      await toggle("b");
      await checkPair();
      assert.equal(await search.inputValue(), "周宁");
      assert.equal((await read()).revision, 2);
      if (!mobile) {
        await pick("b").click();
        assert.deepEqual(await selected(), ["b"]);
        await pick("c").click({ modifiers: ["Shift"] });
        await checkPair();
        await pick("g").click({ modifiers: ["Shift"] });
        await btn("查看任务").click();
        assert.equal(await names.getByRole("listitem").count(), 5);
        await btn("下一页已选任务").click();
        assert.match(await names.innerText(), /交付g/);
        await toggle("g");
        assert.equal(await btn("下一页已选任务").count(), 0);
        assert.equal(await names.getByRole("listitem").count(), 5);
        assert.equal(await search.inputValue(), "周宁");
      }
      await btn("关闭操作面板").click();
      if (
        mobile &&
        (!process.env.WB_ENGINE || process.env.WB_ENGINE === "chromium")
      ) {
        const session = await page.context().newCDPSession(page);
        for (const [type, id] of [
          ["touchStart", "b"],
          ["touchMove", "c"],
          ["touchEnd"],
        ]) {
          const r = id && (await pick(id).boundingBox());
          await session.send("Input.dispatchTouchEvent", {
            type,
            touchPoints: r
              ? [{ x: r.x + r.width / 2, y: r.y + r.height / 2, id: 1 }]
              : [],
          });
        }
        await session.detach();
      } else await pick("b").dragTo(pick("c"));
      await panel.waitFor();
      await checkPair();
      await btn("分给周宁").click();
      assert.equal((await read()).revision, 2);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const { data, revision } = await read();
      assert.equal(revision, 3);
      assert.deepEqual(data.projects[0].studio.batches, [["b", "c"]]);
    },
  );
  await studio(
    (project) => {
      for (const [index, task] of project.rootTasks.slice(0, 3).entries()) {
        task.owner = index < 2 ? "p0" : "p2";
        task.start = "2027-01-0" + (index + 4);
      }
      project.studio = {
        order: ["a", "b", "c", "d"],
        batches: [["a", "b"]],
        fixed: [],
      };
    },
    async ({ dialog, row, read, btn }) => {
      const panel = dialog.locator(".studioAssign");
      const pick = (id) => row(id).locator(".studioPick");
      await row("a").locator(".studioOwner").click();
      assert.match(await panel.innerText(), /2 项 · 2 人日/);
      const toggle = (id) =>
        mobile
          ? pick(id).tap()
          : pick(id).click({
              modifiers: [process.platform === "darwin" ? "Meta" : "Control"],
            });
      await toggle("c");
      assert.match(
        await panel.innerText(),
        /1 项 · 1 人日/,
        "原组不应混入新选区",
      );
      const keep = panel.locator(".studioKeep");
      await keep.click();
      assert.equal(await keep.getAttribute("aria-pressed"), "true");
      assert.equal(await btn("分给周宁").count(), 0);
      await toggle("d");
      await btn("分给周宁").waitFor();
      assert.match(await panel.innerText(), /2 项 · 2 人日/);
      assert.equal(await keep.count(), 0);
      assert.equal((await read()).revision, 2);
    },
  );
}
// Switching to the owner of a group ends the earlier range. A stale anchor
// on the far side of that group used to select a instead of the clicked d.
await studio(
  (project) => {
    project.rootTasks[1].owner = project.rootTasks[2].owner = "p0";
    project.rootTasks.push({ ...project.rootTasks[3], id: "e", name: "任务e" });
    project.studio = {
      order: ["a", "b", "c", "d", "e"],
      batches: [["b", "c"]],
      fixed: [],
    };
  },
  async ({ page, dialog, row, read, btn }) => {
    const pick = (id) => row(id).locator(".studioPick");
    const shift = (id) => pick(id).click({ modifiers: ["Shift"] });
    const toggle = (id) =>
      pick(id).click({
        modifiers: [process.platform === "darwin" ? "Meta" : "Control"],
      });
    const selected = () =>
      dialog
        .locator('.studioRow:has(.studioPick[aria-pressed="true"])')
        .evaluateAll((rows) => rows.map((r) => r.dataset.studioTask));
    await pick("a").click();
    await row("b").locator(".studioOwner").click();
    await shift("d");
    assert.deepEqual(await selected(), ["d"], "换人后 Shift 不能选回 A");
    await shift("e");
    assert.deepEqual(await selected(), ["d", "e"]);
    await shift("d");
    assert.deepEqual(await selected(), ["d"]);
    await toggle("a");
    await toggle("a");
    await shift("d");
    assert.deepEqual(await selected(), ["d"], "已取消的 A 不能作为扩选起点");
    await pick("a").click();
    await row("d").locator(".studioOwner").click();
    await pick("d").focus();
    await page.keyboard.press("Shift+ArrowDown");
    assert.deepEqual(await selected(), ["d", "e"]);
    await shift("d");
    assert.deepEqual(await selected(), ["d"]);
    await btn("分给周宁").click();
    await btn("预览更改").click();
    assert.equal((await read()).revision, 2);
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const { data, revision } = await read();
    assert.equal(revision, 3);
    assert.deepEqual(data.projects[0].studio.batches, [["b", "c"]]);
    assert.deepEqual(
      data.projects[0].rootTasks.map((t) => t.owner),
      ["", "p0", "p0", "p2", ""],
    );
  },
);
console.log("触摸加选和取消、同名任务核对、键盘扩选、连续拖选与换人后重新划选通过");
