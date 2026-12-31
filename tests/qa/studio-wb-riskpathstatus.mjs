import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const conflict = process.env.STUDIO_PATH_CONFLICT === "1";
const hidden = process.env.STUDIO_PATH_HIDDEN === "1";
await studio(
  (p, data) => {
    p.name = "主项目";
    const [a, b, c] = p.rootTasks;
    Object.assign(a, {
      name: "验收",
      start: conflict ? "2027-01-04" : "2027-01-06",
      owner: "p0",
      predecessors: [
        { id: "b", type: "FS", lag: 0 },
        { id: "ext", type: "FS", lag: 0 },
      ],
    });
    Object.assign(b, {
      name: hidden ? "外部 / 开\u200b发" : "外部 / 开发",
      start: "2027-01-04",
      owner: "p1",
    });
    Object.assign(c, {
      name: "主项目 / 外部 / 开发",
      start: "2027-01-04",
      owner: "p3",
    });
    a.predecessors.push({ id: "c", type: "FS", lag: 0 });
    p.rootTasks = [b, c, a];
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
    const text = await dialog
      .locator(".studioStatus > span")
      .getAttribute("title");
    const origins = text
      .split(" → ")[0]
      .replace(/^前置 · /, "")
      .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
      .split("、");
    console.log({ conflict, hidden, origins });
    assert.equal(origins.length, 3);
    assert.equal(new Set(origins).size, 3);
    const details = dialog.locator(".studioInspector");
    const notes = await details.locator(".studioWarn").allInnerTexts();
    assert.equal(
      new Set(
        notes.map((x) => x.replace(/\p{Default_Ignorable_Code_Point}/gu, "")),
      ).size,
      conflict ? 3 : 0,
    );
    await page.keyboard.press("Escape");
    assert.equal(await btn("1 项需核对").count(), Number(conflict));
    assert.deepEqual(await read(), initial);
  },
);
