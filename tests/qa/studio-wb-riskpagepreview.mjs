import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = 40;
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
      start: "2027-02-02",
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
        name: "立项",
        description: "上线前核对清单",
        owner: "p2",
        start: "",
        predecessors: [],
      },
      {
        ...base,
        name: "上线",
        id: "other",
        owner: "p0",
        start: "2027-02-02",
        predecessors: [
          ...sources.map((t) => ({ id: t.id, type: "FS", lag: 0 })),
          { id: "a", lag: 0 },
        ],
      },
    ];
  },
  async ({ btn, dialog, read, row, page }) => {
    const original = await read();
    page.setDefaultTimeout(15000);
    const mobile = process.env.WB_MOBILE === "1";
    if (mobile && process.env.STUDIO_RISK_LANDSCAPE === "1")
      await page.setViewportSize({ width: 568, height: 320 });
    const click = (e) => (mobile ? e.tap() : e.click());

    const date = dialog.getByLabel("批次起点", { exact: true });
    await click(row("a").locator(".studioName"));
    for (const day of [
      "2027-02-01",
      "2027-02-02",
      "2027-02-03",
      "2027-02-01",
    ]) {
      await date.fill(day);
      await date.blur();
      await click(btn("1 项需核对"));
      const panel = dialog.locator(".studioPanelBody");
      const n = day.endsWith("01") ? 40 : 41;
      const toggle = panel.locator(".studioReasonToggle");
      console.log(day, await toggle.innerText());
      await click(toggle);
      assert.equal(await panel.getByRole("listitem").count(), 40);
      const input = panel.getByLabel("搜索风险原因");
      assert.equal(await input.count(), Number(n === 41));
      if (n === 41) {
        await click(btn("下一页风险原因"));
        assert.match(
          await panel.getByRole("listitem").last().innerText(),
          /立项/,
        );
        await input.fill("立项");
        const last = await panel.getByRole("listitem").allInnerTexts();
        console.log(last);
        assert.ok(last[0].includes(day.endsWith("02") ? "02-03" : "02-04"));
        await input.press("Escape");
      }
      await page.keyboard.press("Escape");
      assert.equal(await date.inputValue(), day);
      assert.ok(await btn("预览更改").isDisabled());
      assert.deepEqual(await read(), original);
    }
  },
);
