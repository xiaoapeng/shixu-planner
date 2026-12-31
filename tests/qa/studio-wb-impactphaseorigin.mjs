import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const id = process.env.STUDIO_PHASE_PICK === "b" ? "b" : "a";
await studio(
  (p, data) => {
    p.name = "主项目";
    for (const suffix of ["a", "b"])
      data.projects.push({
        ...p,
        id: "q" + suffix,
        name: "协作",
        from: "2027-01-04",
        to: "2027-01-07",
        phases: [
          { id: "s" + suffix, name: "开发", date: "2027-01-04", color: 1 },
        ],
        rootTasks: [],
      });
    p.rootTasks[0].start = "2027-01-07";
    p.rootTasks[0].phaseDeadline = { id: "s" + id, advance: 0 };
  },
  async ({ btn, page, read, dialog }) => {
    const initial = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="a"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("投入排期", editor).click();
    await editor.getByLabel("开始日期（选填）").fill("2027-01-08");
    await btn("保存", editor).click();
    const impact = page.locator(".impact");
    const hint = await impact.innerText();
    console.log({ id, hint });
    assert.deepEqual(await read(), initial);
    await btn("返回调整", page).click();
    await impact.waitFor({ state: "hidden" });
    assert.deepEqual(await read(), initial);
    await btn("保存", editor).click();
    assert.equal(await impact.innerText(), hint);
    await btn("仅保存原修改", page).click();
    await impact.waitFor({ state: "hidden" });
    await editor.waitFor({ state: "hidden" });
    const v = await read();
    assert.equal(v.revision, 3);
    const task = v.data.projects[0].rootTasks[0];
    assert.equal(task.start, "2027-01-08");
    assert.equal(task.phaseDeadline.id, "s" + id);
    assert.ok(hint.includes("s" + id) || hint.includes("q" + id));
  },
  "2027-01-04",
);
