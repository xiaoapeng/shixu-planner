import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const inherited = process.env.STUDIO_RISK_PARENT_ONLY === "1";
await studio(
  (p) => {
    const [a, b] = p.rootTasks;
    const pred = { id: "b", type: "FS", lag: 0 };
    Object.assign(a, {
      name: "验收",
      owner: "p0",
      start: "2027-01-04",
      predecessors: inherited ? [] : [{ ...pred }],
    });
    Object.assign(b, { name: "开发", owner: "p1", start: "2027-01-04" });
    p.rootTasks = [b];
    p.features = [
      { id: "group", name: "发布", tasks: [a], color: 0, predecessors: [pred] },
    ];
  },
  async ({ page, btn, dialog, read, openStudio }) => {
    const click = (el) =>
      process.env.WB_MOBILE === "1" ? el.tap() : el.press("Enter");
    page.setDefaultTimeout(5500);
    if (!inherited) {
      await click(btn("依赖 1"));
      await click(btn("解除依赖"));
      await click(btn("预览更改"));
      console.log(await dialog.locator(".studioPanelBody").innerText());
      await click(btn("确认保存"));
      await dialog.waitFor({ state: "hidden" });
      await openStudio();
    }
    await click(btn("1 项需核对"));
    const list = await dialog.locator(".studioListBtn").first().innerText();
    await click(dialog.locator(".studioListBtn").first());
    const f = (await read()).data.projects[0].features[0];
    console.log({ list, f, task: f.tasks[0] });
    assert.equal(f.predecessors[0].id, "b");
    assert.equal(f.tasks[0].predecessors?.length ?? 0, 0);
    assert.match(list, /01-05/);
    assert.ok(/上级|继承|发布|group/.test(list));
  },
);
