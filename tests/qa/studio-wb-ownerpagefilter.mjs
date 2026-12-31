import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fri = "2027-01-29";
await studio(
  (p, data) => {
    p.from = fri;
    data.people = data.people
      .slice(0, 8)
      .map((v, i) => ({
        ...v,
        rate: 1,
        windows: [],
        name: i % 2 ? "周宁" : "周\u200b宁",
      }));
    Object.assign(p.rootTasks[0], {
      owner: "p0",
      start: fri,
      days: 0.5,
      rate: 0.5,
    });
    data.projects.push({
      ...p,
      id: "q",
      name: "外部",
      rootTasks: [
        {
          ...p.rootTasks[1],
          id: "ext",
          owner: "p7",
          start: fri,
          days: 0.89,
          profile: [0.62, 0.27],
        },
      ],
    });
  },
  async ({ row, btn, dialog, read }) => {
    const before = await read();
    await row("a").locator(".studioOwner").click();
    const input = dialog.getByLabel("搜索负责人"),
      keep = dialog.locator(".studioKeep"),
      rows = dialog.locator(".studioAssignRow");
    const ids = () =>
      rows.evaluateAll((rs) =>
        rs.map((r) => r.getAttribute("aria-label").split(" ").at(-1)),
      );
    await input.fill("周宁");
    console.log(await ids());
    assert.deepEqual(await ids(), ["p0", "p1", "p2", "p3", "p4"]);
    await btn("下一页成员").click();
    assert.deepEqual(await ids(), ["p5", "p6", "p7"]);
    await rows
      .last()
      .getByText(/按余量改派/)
      .first()
      .waitFor();
    assert.equal(await keep.innerText(), "可保期 6 人");
    await keep.click();
    assert.deepEqual(await ids(), ["p1", "p2", "p3", "p4", "p5"]);
    await btn("下一页成员").click();
    assert.deepEqual(await ids(), ["p6"]);
    await input.fill("p7");
    assert.deepEqual(await ids(), []);
    await input.press("Escape");
    assert.equal(await keep.getAttribute("aria-pressed"), "true");
    await input.fill("周\u200b宁");
    assert.deepEqual(await ids(), ["p1", "p2", "p3", "p4", "p5"]);
    await btn("下一页成员").click();
    await rows.first().click();
    await btn("预览更改").click();
    assert.match(
      await dialog.locator(".studioPanelBody").innerText(),
      /编号 p6/,
    );
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 3);
    assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
    assert.deepEqual(latest.data.people, before.data.people);
    assert.deepEqual(latest.data.projects[0].rootTasks[0], {
      ...before.data.projects[0].rootTasks[0],
      owner: "p6",
    });
  },
);
