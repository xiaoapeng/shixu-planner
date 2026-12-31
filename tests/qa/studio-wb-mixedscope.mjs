import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const branch = process.env.STUDIO_SCOPE_PEER || "extra";
const pure = process.env.STUDIO_SCOPE_PURE === "1";
assert.ok(["extra", "locked", "skill", "freeze", "batch"].includes(branch));
const swap = process.env.STUDIO_SCOPE_SWAP === "1";
const fri = "2027-01-29";
const [pending, dated] = swap ? ["b", "a"] : ["a", "b"];
await studio(
  (p, data) => {
    const [a, b, c, d] = p.rootTasks;
    Object.assign(swap ? a : b, {
      owner: "p2",
      start: fri,
      profile: [0.4, 0.1, 0.5],
    });
    if (pure) Object.assign(swap ? b : a, { owner: "p2", start: "2027-02-03" });
    p.features = [{ id: "feature1", name: "开发", color: 0, tasks: [a, c] }];
    p.rootTasks = [b, d];
    p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    if (branch === "batch") {
      p.rootTasks.push({
        ...d,
        id: "e",
        name: "任务e",
        owner: "p2",
        start: "2027-02-04",
      });
      p.studio.order = swap ? [..."eabcd"] : [..."abecd"];
    }
    data.projects.push({
      ...p,
      id: "other",
      name: "外部",
      features: [],
      studio: undefined,
      rootTasks: [
        { ...d, id: "external", owner: "p2", start: fri, days: 0.6, rate: 0.6 },
      ],
    });
  },
  async ({ row, btn, save, read, rebase, dialog, page, openStudio }) => {
    await row("c").locator(".studioOwner").click();
    await btn("分给林晓").click();
    await row("a").locator(".studioPick").click();
    await row("b")
      .locator(".studioPick")
      .click({ modifiers: ["Shift"] });
    await btn("分给周宁").click();
    await row("d").locator(".studioRank").press("ArrowUp");
    const restore = async () => {
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await dialog.getByText(/已恢复本标签页的试排草稿/).waitFor();
    };
    if (process.env.STUDIO_SCOPE_RESTORE === "before") await restore();
    const { data } = await read();
    const [p, q] = data.projects;
    const tasks = Object.fromEntries(
      [...p.rootTasks, ...p.features[0].tasks].map((t) => [t.id, t]),
    );
    if (branch !== "batch") q.rootTasks[0].days = q.rootTasks[0].rate = 0.61;
    if (branch === "locked") tasks[dated].locked = true;
    if (branch === "skill")
      tasks[pending].skills = [{ name: "联调验收", level: 5 }];
    if (branch === "freeze") p.freezeUntil = fri;
    if (branch === "batch") {
      p.studio.batches = [swap ? ["e", "a"] : ["b", "e"]];
    }
    await save(data);
    await rebase();
    const alert = (
      await dialog.locator(".studioPanel.rebase [role=alert]").allInnerTexts()
    ).join(" ");
    console.log({ swap, branch, alert });
    const before = await read();
    assert.equal(before.revision, 3);
    assert.deepEqual(before.data, data);
    if (branch !== "extra") {
      assert.match(alert, /第 2 步未完成/);
      assert.match(
        alert,
        { locked: /锁定/, freeze: /冻结/, skill: /联调验收/, batch: /批次/ }[
          branch
        ],
      );
      return;
    }
    assert.equal(alert, "");
    if (process.env.STUDIO_SCOPE_RESTORE === "after") await restore();
    await btn("撤销").click();
    await btn("重做").click();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden", timeout: 3000 });
    tasks[pending].owner = "p2";
    tasks.c.owner = "p0";
    p.studio = {
      order: [..."abdc"],
      fixed: [],
      batches: pure ? [["a", "b"]] : [],
    };
    const after = await read();
    assert.equal(after.revision, 4);
    assert.deepEqual(after.data, data);
  },
);
