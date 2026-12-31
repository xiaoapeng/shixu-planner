import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = 41;
const id = (i) => "src" + String(i).padStart(3, "0");
await studio(
  (p, data) => {
    p.name = "项目";
    data.calendar["2027-02-01"] = false;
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
      start: "2027-01-29",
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
        start: "",
        predecessors: sources.map((t) => ({ id: t.id, type: "FS", lag: 0 })),
      },
      {
        ...base,
        name: "独立项",
        id: "other",
        owner: "p0",
        start: "2027-02-03",
        predecessors: [{ id: "a", lag: 0 }],
      },
    ];
  },
  async ({ btn, dialog, read, row, page, save, rebase, openStudio }) => {
    const original = await read();
    page.setDefaultTimeout(7000);
    await btn("全局").click();
    const name = row("a").locator(".studioName");
    const date = dialog.getByLabel("批次起点", { exact: true });
    const click = (e) =>
      process.env.WB_MOBILE === "1" ? e.tap() : e.press("Enter");
    await click(name);
    await date.fill("2027-01-29");
    for (const [day, inc, out] of [
      ["", true, true],
      ["2027-01-29", false, false],
      ["2027-02-02", false, false],
      ["2027-02-03", false, true],
    ]) {
      await date.fill(day);
      await date.blur();
      await click(name);
      const body = dialog.locator(".studioInspectorBody");
      console.log({ day, inc, out });
      assert.equal(await date.inputValue(), day);
      assert.ok(
        (await body.innerText()).includes(
          !day ? "未排期" : day === "2027-01-29" ? "2027-02-02" : day,
        ),
      );
      assert.equal(
        await body.locator(".studioInspectorRisk").count(),
        Number(inc),
      );
      await click(btn("查看相关依赖（42）"));
      assert.equal(
        (
          await dialog.locator(".studioPanel .panelTitle strong").innerText()
        ).includes("尚未确认落位"),
        !!day,
      );
      const pairs = dialog.locator(".studioPair");
      assert.equal(await pairs.count(), 40);
      assert.equal(
        await pairs.filter({ hasText: "需核对日期" }).count(),
        inc ? 40 : 0,
      );
      await click(btn("下一页依赖"));
      assert.equal(await pairs.count(), 2);
      assert.equal(
        (await pairs.first().innerText()).includes("需核对日期"),
        inc,
      );
      assert.equal(
        (await pairs.last().innerText()).includes("需核对日期"),
        out,
      );
      const search = dialog.getByLabel("搜索依赖", { exact: true });
      await search.fill("src040");
      assert.equal(await pairs.count(), 1);
      assert.equal(
        (await pairs.first().innerText()).includes("需核对日期"),
        inc,
      );
      await search.press("Escape");
      await search.press("Escape");
      assert.equal(await date.inputValue(), day);
      assert.ok(await btn("预览更改").isDisabled());
      assert.deepEqual(await read(), original);
    }
    await date.fill("2027-01-29");
    // A cannot be moved behind its successor. Keep the typed date even when this reorder is rejected.
    await row("a").locator(".studioRank").press("ArrowDown");
    assert.ok(await btn("预览更改").isDisabled());
    const next = structuredClone(original.data);
    next.calendar["2027-02-01"] = true;
    await save(next);
    await rebase();
    await click(name);

    async function bodyText() {
      return dialog.locator(".studioInspectorBody").innerText();
    }
    assert.equal(await date.inputValue(), "2027-01-29");
    assert.match(await bodyText(), /2027-02-01/);
    await page.keyboard.press("Escape");
    await btn("确认落位").click();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    await openStudio();
    const latest = await read();
    assert.equal(latest.revision, 4);
    assert.equal(latest.data.projects[0].rootTasks[0].start, "2027-02-01");
    assert.deepEqual(latest.data.projects[1], next.projects[1]);
  },
);
