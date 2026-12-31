import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const edge = process.env.STUDIO_INHERIT_EDGE === "1";
const rest = process.env.STUDIO_INHERIT_REST === "1";
const advanced = !edge && process.env.STUDIO_INHERIT_ADVANCE === "1";
const deadline = (id, advance = 0) => ({ id, advance });
const stages = (prefix, dates) =>
  dates.map((date, i) => ({
    id: prefix + i,
    date,
    name: "阶段" + prefix + i,
    color: i,
  }));
await studio(
  (p, data) => {
    if (edge) data.calendar["2027-01-01"] = false;
    if (rest) data.calendar["2027-03-31"] = false;
    const [a, b, c, d] = p.rootTasks;
    data.projects.push({
      ...p,
      id: "foreign",
      name: "远端阶段",
      rootTasks: [],
      phases: stages("f", [p.from, edge ? "2027-01-03" : "2027-03-01"]),
    });
    p.phases = stages("s", [p.from, edge ? "2027-01-02" : "2027-02-01"]);
    [a, b, c, d].forEach((t, i) =>
      Object.assign(t, { owner: "p2", start: "2027-01-0" + (4 + i) }),
    );
    a.phaseDeadline = deadline("s1");
    b.phaseDeadline = deadline("s0");
    c.phaseDeadline = deadline("s1");
    p.features = [
      {
        id: "top",
        name: "平台",
        color: 0,
        phaseDeadline: deadline("f0", Number(advanced)),
        tasks: [],
      },
      { id: "inner", name: "接口", color: 1, parentId: "top", tasks: [a, b] },
    ];
    p.rootTasks = [c, d];
    p.studio = { order: [..."abcd"], batches: [[..."abc"]], fixed: [] };
  },
  async ({ page, btn, row, dialog, read, save, rebase, openStudio }) => {
    await btn("全局").click();
    const markers = (id) =>
      row(id)
        .locator(".studioDeadline")
        .evaluateAll((els) => els.map((el) => el.title));
    const check = async (latest = false, folded = false) => {
      const expected = edge
        ? [latest ? "2027-01-03" : "2027-01-02", "2027-01-01", "2027-03-31"]
        : [
            advanced
              ? latest
                ? "2027-02-25"
                : "2027-02-26"
              : latest
                ? "2027-03-01"
                : "2027-02-28",
            "2027-01-31",
            "2027-03-31",
          ];
      if (folded) await btn("展开A批").click();
      for (const [index, id] of [..."abc"].entries())
        assert.deepEqual(await markers(id), ["阶段截止 " + expected[index]]);
      await btn("折叠A批").click();
      expected.sort();
      console.log(advanced, latest, expected);
      assert.deepEqual(
        await markers("a"),
        edge
          ? [
              "阶段截止 " + expected.slice(0, 2).join("、"),
              "阶段截止 " + expected[2],
            ]
          : expected.map((d) => "阶段截止 " + d),
      );
      const labels = await row("a").locator(".studioDeadline button").all();
      const found = [];
      for (const label of labels) {
        if (process.env.WB_MOBILE === "1") await label.tap();
        else await label.press("Enter");
        const tip = dialog.locator(".studioScaleDetail");
        found.push(...(await tip.innerText()).match(/2027-\d\d-\d\d/g));
        await page.keyboard.press("Escape");
        await tip.waitFor({ state: "hidden" });
      }
      assert.deepEqual(
        found,
        expected.filter(
          (day) =>
            day.startsWith("2027-01") ||
            day === "2027-02-28" ||
            (rest && day === "2027-03-31"),
        ),
      );
      await dialog.getByLabel("休息日").setChecked(true);
      assert.deepEqual(
        await markers("a"),
        expected.map((d) => "阶段截止 " + d),
      );
      assert.equal(await row("a").locator(".studioDeadline button").count(), 0);
      await dialog.getByLabel("休息日").setChecked(false);
      await btn("展开A批").click();
    };
    await check();
    await row("b").locator(".studioRank").press("ArrowDown");
    const { data } = await read();
    data.projects[1].phases[1].date = edge ? "2027-01-04" : "2027-03-02";
    data.calendar["2027-02-26"] = false;
    await btn("折叠A批").click();
    await save(data);
    await rebase();
    await check(true, true);
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    await openStudio();
    await btn("全局").click();
    await check(true);
    data.projects[0].studio = {
      order: [..."acbd"],
      batches: [[..."acb"]],
      fixed: [],
    };
    const result = await read();
    assert.equal(result.revision, 4);
    assert.deepEqual(result.data, data);
  },
);
