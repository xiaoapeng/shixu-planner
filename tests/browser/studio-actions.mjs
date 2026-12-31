import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

await studio(
  (project) => {
    project.rootTasks = project.rootTasks.slice(0, 1);
  },
  async ({ dialog, btn, read, row, openStudio, page }) => {
    const original = await read();
    await row("a").locator(".studioOwner").click();
    await btn("分给林晓").click();
    await dialog.locator(".studioAssign").waitFor({ state: "hidden" });
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    const project = latest.data.projects[0];
    assert.equal(latest.revision, original.revision + 1);
    assert.equal(project.rootTasks[0].owner, "p0");
    assert.deepEqual(project.studio?.batches ?? [], [], "只给一项分人不应成组");
    await page.reload();
    await openStudio();
    await row("a").waitFor();
    assert.equal(await dialog.locator(".studioGroup").count(), 0);
  },
);

await studio(
  (project) => {
    project.from = "2027-01-04";
    project.rootTasks = project.rootTasks.slice(0, 3);
    for (const [index, task] of project.rootTasks.entries())
      Object.assign(task, { owner: "p2", start: "2027-01-0" + (index + 4) });
    project.studio = {
      order: ["a", "b", "c"],
      batches: [["a", "b", "c"]],
      fixed: [],
    };
  },
  async ({ page, dialog, btn, read, row, openStudio }) => {
    const original = await read();
    const bottom = dialog.locator(".studioBottom");
    const quick = (name) => btn(name, bottom);
    const selectLast = () => row("c").locator(".studioRank").click();
    const start = bottom.getByLabel("批次起点");
    const groups = dialog.locator(".studioGroup");
    const assertGroupSize = async (size) => {
      assert.equal(await groups.count(), 1);
      assert.equal(
        await groups.locator(".studioHandle small").innerText(),
        String(size),
      );
    };
    const owners = () =>
      dialog.locator(".studioOwner > span:last-child").allInnerTexts();
    const changeOwner = async (size) => {
      await quick(size === 1 ? "换人" : "整组换人").click();
      const summary = await dialog
        .locator(".studioAssignSummary strong")
        .innerText();
      assert.equal(summary, size + " 项 · " + size + " 人日");
      await btn("分给林晓").click();
      await dialog.locator(".studioAssign").waitFor({ state: "hidden" });
    };
    const save = async (revision) => {
      await btn("预览更改").click();
      await btn("确认保存").waitFor();
      assert.equal((await read()).revision, revision, "预览时应保留正式排期");
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, revision + 1);
      return latest.data.projects[0];
    };

    await selectLast();
    assert.ok(
      await quick("单独排期").isVisible(),
      "点选组内第三项后可直接单独排期",
    );
    assert.ok(await quick("整组换人").isVisible());
    await changeOwner(3);
    assert.deepEqual(await owners(), ["林晓", "林晓", "林晓"]);
    await btn("撤销").click();
    assert.deepEqual(await owners(), ["周宁", "周宁", "周宁"]);
    assert.ok(await btn("预览更改").isDisabled());

    await btn("折叠A批").click();
    assert.ok(await quick("单独排期").isHidden(), "折叠时不能默认操作第一项");
    await quick("展开选任务").click();
    await row("c").waitFor();
    await selectLast();
    await quick("管理批次").click();
    await btn("解散").waitFor();
    await btn("关闭操作面板").click();

    await quick("单独排期").click();
    await assertGroupSize(2);
    assert.ok(await row("c").locator(".studioGroup").isHidden());
    assert.ok(await row("c").locator(".studioBar.canMove").isVisible());
    assert.equal(await start.inputValue(), "2027-01-06");
    assert.ok(await quick("换人").isVisible());
    await quick(/和上方 A 组合并/).click();
    await assertGroupSize(3);
    assert.ok(await btn("预览更改").isDisabled(), "合并后应与原布局一致");
    await btn("撤销").click();
    await assertGroupSize(2);
    assert.ok(await row("c").locator(".studioGroup").isHidden());
    const split = await save(original.revision);
    assert.deepEqual(split.studio.batches, [["a", "b"]]);
    assert.deepEqual(split.rootTasks, original.data.projects[0].rootTasks);

    await page.reload();
    await openStudio();
    await selectLast();
    await changeOwner(1);
    assert.deepEqual(await owners(), ["周宁", "周宁", "林晓"]);
    assert.ok(await quick(/和上方 A 组合并/).isHidden(), "不同负责人不能合并");
    await start.fill("2027-01-11");
    await quick("整体平移").click();
    const changed = await save(original.revision + 1);
    assert.deepEqual(changed.studio, split.studio);
    assert.deepEqual(
      changed.rootTasks,
      split.rootTasks.map((task) =>
        task.id === "c" ? { ...task, owner: "p0", start: "2027-01-11" } : task,
      ),
    );
  },
);
console.log(
  "桌面快捷操作通过，整组换人、折叠防误选、单独排期、合并撤销及逐项保存回读",
);
