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
            ? "「项目 / 联调→验收」"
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
  },
  async ({ btn, dialog, read, row, page, save }) => {
    const original = await read();
    page.setDefaultTimeout(15000);
    const mobile = process.env.WB_MOBILE === "1";
    if (mobile && process.env.STUDIO_RISK_LANDSCAPE === "1")
      await page.setViewportSize({ width: 568, height: 320 });
    const click = (e) => (mobile ? e.tap() : e.click());
    await row("a").locator(".studioRank").press("ArrowDown");
    await click(btn("2 项需核对"));
    const body = dialog.locator(".studioPanelBody");
    const entries = body.locator(".studioListBtn");
    assert.equal(await entries.count(), 2);

    const toggle = body.getByRole("button", { name: /上线.*条原因/ });
    const reasons = body.getByRole("listitem");
    const input = body.getByLabel("搜索风险原因");
    await click(toggle);
    await input.fill("联调→验收 01-05");
    assert.equal(await reasons.count(), 2);

    const latest = await read();
    assert.deepEqual(original, latest);
    latest.data.projects[1].rootTasks.at(-1).start = "2027-01-07";
    await save(latest.data);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await dialog
      .locator(".studioFlash")
      .filter({ hasText: "核对新版本" })
      .waitFor();
    assert.equal(await input.inputValue(), "联调→验收 01-05");
    assert.equal(await reasons.count(), 2);
    await input.press("Escape");
    assert.equal(await input.inputValue(), "");
    await input.press("Escape");
    await input.waitFor({ state: "hidden" });
    assert.ok(await btn("预览更改").isDisabled());
    await click(btn("核对新版本"));
    await click(btn("重算并核对"));
    await click(btn("2 项需核对"));
    await click(toggle);
    await input.fill("联调→验收 01-08");
    console.log(await reasons.allInnerTexts());
    assert.equal(await reasons.count(), 1);
    await input.press("Escape");
    await input.press("Escape");
    await click(btn("预览更改"));
    await click(btn("确认保存"));
    await dialog.waitFor({ state: "hidden" });
    const final = await read();
    assert.equal(final.revision, 4);
    assert.equal(final.data.projects[1].rootTasks.at(-1).start, "2027-01-07");
    assert.deepEqual(final.data.projects[0].studio.order, ["other", "a"]);
  },
);
