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
  async ({ btn, dialog, read, row, page }) => {
    const original = await read();
    page.setDefaultTimeout(12000);
    const mobile = process.env.WB_MOBILE === "1";
    if (mobile && process.env.STUDIO_RISK_LANDSCAPE === "1")
      await page.setViewportSize({ width: 568, height: 320 });
    const click = (e) => (mobile ? e.tap() : e.click());
    await click(btn("2 项需核对"));
    const body = dialog.locator(".studioPanelBody");
    const entries = body.locator(".studioListBtn");
    assert.equal(await entries.count(), 2);

    const toggles = body.locator(".studioReasonToggle");
    const reasons = body.getByRole("listitem");
    const input = body.getByLabel("搜索风险原因");
    await click(toggles.first());
    await input.fill("联调→验收 01-05");
    assert.equal(await reasons.count(), 2);
    await input.press("Escape");
    assert.equal(await input.inputValue(), "");
    await body
      .getByLabel("风险原因页码")
      .selectOption(String(Math.ceil(total / 40)));
    assert.match(await reasons.last().innerText(), /01-05/);
    await click(toggles.last());
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r())),
        ),
    );
    const hit = await toggles.last().evaluate((el) => {
      const b = el.getBoundingClientRect();
      return {
        top: b.top,
        bottom: b.bottom,
        h: innerHeight,
        focus: document.activeElement === el,
        hit: el.contains(
          document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2),
        ),
      };
    });
    console.log(hit);
    assert.equal(await input.inputValue(), "");
    assert.equal(await body.getByLabel("风险原因页码").inputValue(), "1");
    assert.match(await reasons.first().innerText(), /01-06/);
    await input.fill("01-05");
    assert.equal(await reasons.count(), 0);
    await click(toggles.first());
    assert.equal(await input.inputValue(), "");
    assert.match(await reasons.first().innerText(), /01-05/);
    await click(entries.last());
    await entries.first().waitFor({ state: "hidden" });
    assert.equal(
      await row("other").locator(".studioName").getAttribute("aria-current"),
      "true",
    );
    assert.deepEqual(await read(), original);
    assert.ok(hit.hit);
  },
);
