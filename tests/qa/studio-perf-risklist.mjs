import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = Number(process.env.STUDIO_RISK_LINKS || 400);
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
        name: "W".repeat(75),
        id: "other",
        owner: "p0",
        start: "2027-01-04",
        predecessors: [{ id: "a", lag: 0 }],
      },
    ];
  },
  async ({ btn, dialog, read, row, page }) => {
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
    const measure = await body.evaluate((el) => {
      const buttons = Array.from(el.querySelectorAll(".studioListBtn"));
      return {
        width: el.clientWidth,
        fullWidth: el.scrollWidth,
        view: el.clientHeight,
        h: el.scrollHeight,
        top: el.scrollTop,
        first: buttons[0].offsetHeight,
        last: buttons[1].offsetTop - buttons[0].offsetTop,
        lastLabel: buttons[1].querySelector("strong").getBoundingClientRect()
          .width,
        second: buttons[1].scrollWidth,
      };
    });
    console.log({ total, mobile, measure });
    assert.ok(measure.fullWidth <= measure.width + 1);
    const legacy = process.env.STUDIO_RISK_LEGACY === "1";
    const compact = total > 3 && !legacy;
    const toggle = body.getByRole("button", { name: /上线.*条原因/ });
    if (compact) {
      assert.ok(measure.last < measure.view);
      assert.equal(await body.getByRole("listitem").count(), 0);
      await click(toggle);
      const reasons = body.getByRole("listitem");
      assert.equal(await reasons.count(), Math.min(40, total));
      if (total > 40)
        await body
          .getByLabel("风险原因页码")
          .selectOption(String(Math.ceil(total / 40)));
      assert.match(await reasons.last().innerText(), /联调→验收/);
      await click(toggle);
      assert.equal(await reasons.count(), 0);
    } else if (total > 2)
      assert.match(await entries.first().innerText(), /联调→验收/);
    if (!mobile) {
      await entries.first().focus();
      // In this WebKit context plain Tab skips native buttons.
      const tab = process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab";
      await page.keyboard.press(tab);
      if (compact) {
        assert.ok(await toggle.evaluate((el) => document.activeElement === el));
        await page.keyboard.press(tab);
      }
      assert.ok(
        await entries.last().evaluate((el) => document.activeElement === el),
      );
      await page.keyboard.press("Enter");
    } else await click(entries.last());
    await entries.first().waitFor({ state: "hidden" });
    assert.equal(
      await row("other").locator(".studioName").getAttribute("aria-current"),
      "true",
    );
    assert.deepEqual(await read(), original);
  },
);
