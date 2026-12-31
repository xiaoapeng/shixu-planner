import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = Number(process.env.STUDIO_RISK_PAGE_LINKS || 41);
const id = (i) => "src" + String(i).padStart(3, "0");
await studio(
  (p, data) => {
    p.name = "项目";
    const base = p.rootTasks[0];
    const sources = Array.from({ length: total }, (_, i) => ({
      ...base,
      id: id(i),
      name:
        i < 2
          ? "开发"
          : i === 2
            ? "接口「联调」验收"
            : i === total - 1
              ? "联调→验收"
              : "接口" + i,
      start: "2027-01-04",
      rate: 0.01,
      days: 0.01,
      owner: "p1",
    }));
    data.projects.push({
      ...p,
      id: "extern",
      name: "外部",
      rootTasks: sources,
    });
    p.rootTasks = [
      {
        ...base,
        id: "a",
        name: "上线",
        description: "上线前核对清单",
        owner: "p2",
        start: "2027-01-04",
        predecessors: sources.map((t) => ({ id: t.id, type: "FS", lag: 0 })),
      },
      {
        ...base,
        name: "复核",
        id: "other",
        owner: "p0",
        start: "2027-01-04",
        predecessors: sources.map((t) => ({ id: t.id, type: "FS", lag: 1 })),
      },
    ];
    const a = p.rootTasks.shift();
    p.features = [
      {
        id: "group",
        name: "发布",
        tasks: [a],
        color: 0,
        predecessors: a.predecessors,
      },
    ];
    a.predecessors = [];
  },
  async ({ btn, dialog, read, page, row }) => {
    const original = await read();
    page.setDefaultTimeout(12000);
    const mobile = process.env.WB_MOBILE === "1";
    if (mobile && process.env.STUDIO_RISK_LANDSCAPE === "1")
      await page.setViewportSize({ width: 568, height: 320 });
    const click = (e) => (mobile ? e.tap() : e.click());

    await click(row("a").locator(".studioName"));
    const inspector = dialog.locator(".studioInspector");
    await click(btn("查看 " + total + " 条上级前置", inspector));
    const input = inspector.getByLabel("搜索上级前置");
    const list = inspector.getByRole("listitem");
    await input.fill("接口「联调」验收");
    const raw = await list.count();
    await input.fill("联调");
    const partial = await list.count();
    console.log({ raw, partial, text: await list.allInnerTexts() });
    await input.press("Escape");
    assert.equal(await input.inputValue(), "");
    assert.equal(await list.count(), 40);
    await input.press("Escape");
    await inspector.waitFor({ state: "hidden" });
    assert.deepEqual(await read(), original);
    assert.equal(raw, 1);
  },
);
