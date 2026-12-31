import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const nested = process.env.STUDIO_RISK_NESTED === "1";
const inherited = nested || process.env.STUDIO_RISK_PARENT_ONLY === "1";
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
    if (nested) {
      p.features[0].parentId = "top";
      p.features.unshift({
        id: "top",
        name: "发布",
        tasks: [],
        color: 0,
        predecessors: [{ ...pred }],
      });
    }
  },
  async ({ page, row, btn, dialog, read }) => {
    const initial = await read();
    const click = (el) =>
      process.env.WB_MOBILE === "1" ? el.tap() : el.press("Enter");
    await click(row("a").locator(".studioName"));
    const inspector = dialog.locator(".studioInspector");
    const notes = await inspector.locator(".studioWarn").allInnerTexts();
    const links = await inspector
      .locator(".studioInspectorLinks p")
      .allInnerTexts();
    await page.keyboard.press("Escape");
    await click(btn("1 项需核对"));
    const list = await dialog.locator(".studioListBtn").first().innerText();
    console.log({ notes, links, list });
    assert.deepEqual(await read(), initial);
    assert.equal(notes.length, inherited && !nested ? 1 : 2);
    assert.equal(new Set(notes).size, notes.length);
    assert.ok(/上级|继承|发布|group/.test(list));
  },
);
