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
        name: "独立项",
        id: "other",
        owner: "p0",
        start: "2027-01-07",
        predecessors: [{ id: "a", lag: 0 }],
      },
    ];
  },
  async ({ btn, dialog, read, row, page }) => {
    const original = await read();
    page.setDefaultTimeout(7000);
    const trigger = row("a").locator(".studioName");
    if (process.env.WB_MOBILE === "1") await trigger.tap();
    else await trigger.press("Enter");
    assert.match(
      await dialog.locator(".studioInspectorBody .mdPreview").innerText(),
      /上线前核对清单/,
    );
    const body = dialog.locator(".studioInspectorBody"),
      warnings = body.locator(".studioWarn");
    const count = total + 1;
    console.log((await body.innerText()).slice(-220));
    const click = async (e) =>
      process.env.WB_MOBILE === "1" ? await e.tap() : await e.press("Enter");
    const links = body.locator(".studioInspectorLinks");
    assert.equal(await links.locator("p").count(), count > 3 ? 0 : count);
    if (count > 3)
      assert.ok(
        (await links.innerText()).includes("前置 " + total + " · 后续 1"),
      );
    const risk = body.locator(".studioInspectorRisk");
    if (total > 3) {
      assert.equal(await warnings.count(), 0);
      assert.equal(await risk.getAttribute("aria-expanded"), "false");
      await click(risk);
      assert.equal(await risk.getAttribute("aria-expanded"), "true");
      assert.equal(await warnings.count(), total);
      assert.match(await warnings.first().innerText(), /开发（src000）/);
      assert.match(await warnings.last().innerText(), /联调→验收/);
      await click(risk);
      assert.equal(await warnings.count(), 0);
    } else {
      assert.equal(await risk.count(), 0);
      assert.equal(await warnings.count(), total);
    }
    await click(btn("查看相关依赖（" + count + "）"));
    const pairs = dialog.locator(".studioPair");
    await pairs.first().waitFor();
    assert.equal(await pairs.count(), Math.min(40, count));
    if (count > 40) {
      const pager = dialog.getByLabel("依赖页码", { exact: true });
      await pager.selectOption(String(Math.ceil(count / 40)));
    }
    assert.match(await pairs.last().innerText(), /独立项/);
    assert.equal(await btn("解除依赖", pairs.last()).count(), 1);
    await page.keyboard.press("Escape");
    assert.deepEqual(await read(), original);
  },
);
