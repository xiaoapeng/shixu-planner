import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p, data) => {
    p.name = "主项目";
    const [a, b, c] = p.rootTasks;
    Object.assign(a, {
      name: "验收",
      start: "2027-01-04",
      owner: "p0",
      predecessors: [
        { id: "b", type: "FS", lag: 0 },
        { id: "ext", type: "FS", lag: 0 },
      ],
    });
    Object.assign(b, { name: "外部 / 开发", start: "2027-01-04", owner: "p1" });
    p.rootTasks = [b, a];
    data.projects.push({
      ...p,
      id: "q",
      name: "外部",
      rootTasks: [
        { ...c, id: "ext", name: "开发", start: "2027-01-04", owner: "p2" },
      ],
    });
  },
  async ({ page, row, btn, dialog, read }) => {
    const initial = await read(),
      click = async (el) =>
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
    assert.equal(notes.length, 2);
    assert.equal(new Set(links).size, 2);
    assert.equal(
      new Set(notes).size,
      2,
      "风险原因须能区分本项目原名和外项目前置路径",
    );
    assert.ok(list.includes("主项目 / 外部 / 开发") || list.includes("编号 b"));
  },
);
