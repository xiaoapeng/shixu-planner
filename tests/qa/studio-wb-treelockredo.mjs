import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const target = process.env.STUDIO_FIRST_TASK === "1" ? "a" : "b";
const guard = process.env.STUDIO_CLEAR_LOCK !== "1";
await studio(
  (p) => {
    p.rootTasks = p.rootTasks.slice(0, 2);
    p.rootTasks.forEach((t, i) =>
      Object.assign(t, {
        locked: guard,
        owner: "p1",
        start: i ? "2027-01-05" : "2027-01-04",
      }),
    );
    p.features = [{ id: "group", name: "发布", tasks: [], color: 0 }];
  },
  async ({ btn, page, read, dialog }) => {
    const initial = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("特性树", page).click();
    await btn("管理层级 · 任务" + target, page).click();
    const editor = page.locator("dialog[open]");
    await editor.getByLabel("移动到").selectOption("group");
    await btn("确认移动", editor).click();
    await editor.waitFor({ state: "hidden" });
    const v3 = await read();
    assert.equal(v3.revision, 3);
    assert.equal(v3.data.projects[0].features[0].tasks[0].id, target);
    assert.equal(v3.data.projects[0].features[0].tasks[0].locked, guard);
    await page.keyboard.press("Control+z");
    await page
      .getByText(/撤销上次修改.*已保存/)
      .first()
      .waitFor();
    const v4 = await read();
    assert.deepEqual(v4.data, initial.data);
    assert.equal(v4.revision, 4);
    const redo = btn("重做", page);
    console.log({
      guard,
      redo: await redo.count(),
      toast: await page.locator(".toast").allInnerTexts(),
    });
    assert.equal(await redo.count(), 1);
    await redo.click();
    await page
      .getByText(/重做上次修改.*已保存/)
      .first()
      .waitFor();
    const v5 = await read();
    assert.equal(v5.revision, 5);
    assert.deepEqual(v5.data, v3.data);
  },
  "2027-01-01",
);
