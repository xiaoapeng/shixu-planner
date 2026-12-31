import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = Number(process.env.STUDIO_RISK_LINKS || 41);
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
              : i === 3
                ? "接口「「联调」」验收"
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
  async ({ btn, dialog, read, page }) => {
    const original = await read();
    page.setDefaultTimeout(7000);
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

    const literal = await reasons.nth(3).innerText();
    const displayed = await reasons.nth(2).innerText();
    await input.fill(displayed);
    const copied = await reasons.count();
    await input.fill("接口「「联调」」验收");
    const both = await reasons.allInnerTexts();
    await input.fill("接口「联调」验收");
    const raw = await reasons.count();
    console.log({ displayed, literal, copied, raw, both });
    assert.deepEqual(await read(), original);
    assert.equal(copied, 1);
    assert.equal(raw, 1);
    assert.ok(both.includes(literal));
    assert.ok(both.includes(displayed));
  },
);
