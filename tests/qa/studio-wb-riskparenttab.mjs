import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = Number(process.env.STUDIO_RISK_LINKS || 3);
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
          ? "开发".repeat(39) + i
          : i === 2
            ? "联调".repeat(39)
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
    p.rootTasks = [
      { ...a, id: "local", name: "立项", owner: "p1", predecessors: [] },
    ];
    p.features = [
      {
        id: "group",
        name: "发布",
        tasks: [a],
        color: 0,
        predecessors: a.predecessors,
      },
    ];
    a.predecessors = [{ id: "local", type: "FS", lag: 0 }];
  },
  async ({ btn, dialog, read, page }) => {
    const original = await read();
    page.setDefaultTimeout(12000);
    const mobile = process.env.WB_MOBILE === "1";
    if (process.env.STUDIO_RISK_WIDE !== "1")
      await page.setViewportSize({ width: 568, height: 320 });
    const click = (e) => (mobile ? e.tap() : e.click());

    await click(btn("依赖 1"));
    await click(btn("解除依赖"));
    await click(btn("预览更改"));
    const panel = dialog.locator(".studioPanelBody");
    if (total > 3) await click(btn("查看 " + total + " 条上级前置", panel));
    const inner = panel.locator(".studioInherited");
    const box = inner.locator(".studioReasonScroll,.studioRelationRows");
    const dimensions = await box.evaluate((el) => ({
      h: el.clientHeight,
      scroll: el.scrollHeight,
      w: el.clientWidth,
      full: el.scrollWidth,
      tab: el.tabIndex,
    }));
    console.log(dimensions);
    const tab = process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab";
    await btn("关闭操作面板").focus();
    const seen = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(tab);
      seen.push(
        await page.evaluate(
          () =>
            document.activeElement.className +
            " " +
            (document.activeElement.getAttribute("aria-label") ||
              document.activeElement.tagName),
        ),
      );
      if (await box.evaluate((e) => document.activeElement === e)) {
        await page.keyboard.press("End");
        break;
      }
    }
    console.log(seen);
    if (dimensions.scroll > dimensions.h) {
      assert.ok(
        await box.evaluate((e) => document.activeElement === e),
        "滚动区超高时键盘须可进入末条上级前置",
      );
      await page.waitForFunction(
        () =>
          document.querySelector(
            ".studioInherited .studioReasonScroll, .studioInherited .studioRelationRows",
          )?.scrollTop > 0,
        undefined,
        { timeout: 2000 },
      );
    }
    if (total > 40) {
      const input = inner.getByLabel("搜索上级前置");
      await input.fill("联调→验收");
      await input.press("Enter");
      assert.equal((await read()).revision, original.revision);
      await input.press("Escape");
      assert.equal(await input.inputValue(), "");
    }
    assert.deepEqual(await read(), original);
    await click(btn("确认保存"));
    await dialog.waitFor({ state: "hidden" });
    const saved = await read();
    assert.equal(saved.revision, 3);
    assert.equal(saved.data.projects[0].features[0].predecessors.length, total);
    assert.equal(
      saved.data.projects[0].features[0].tasks[0].predecessors?.length ?? 0,
      0,
    );
  },
);
