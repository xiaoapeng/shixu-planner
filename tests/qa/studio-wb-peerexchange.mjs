import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const mode of ["regular", "swap", "replace", "moved", "new", "spacing"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      for (const t of p.rootTasks)
        Object.assign(t, { owner: "p2", start: p.from, rate: 0.1, days: 0.1 });
      p.rootTasks[0].name = mode === "spacing" ? "验 收" : "验收";
      p.studio = { order: [..."abcd"], fixed: [], batches: [["a", "b"]] };
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        studio: undefined,
        rootTasks: [
          { ...p.rootTasks[0], id: "ext", name: "值守", days: 0.6, rate: 0.6 },
        ],
      });
    },
    async ({ rebase, read, save, page, btn, dialog, row, openStudio }) => {
      const remote = (await read()).data,
        p = remote.projects[0];
      const [a, , c] = p.rootTasks;
      p.studio.batches = [["b", "c"]];
      if (mode === "swap") [a.name, c.name] = [c.name, a.name];
      if (mode === "replace") {
        p.rootTasks.shift();
        p.studio.order.shift();
        c.name = a.name;
      }
      if (mode === "moved") {
        a.name = "验收前";
        c.name = "验收";
      }
      if (mode === "new") {
        p.rootTasks[0] = { ...a, id: "e" };
        p.studio.order[0] = "e";
        p.studio.batches = [["e", "b"]];
      }
      if (mode === "spacing") {
        a.name = "验收前";
        c.name = "验  收";
      }
      await save(remote);
      await rebase();
      await page.reload();
      await openStudio();
      await row("b").locator(".studioName").click();
      assert.equal(
        await dialog
          .locator('.studioBalance [title^="2027-01-04"]')
          .getAttribute("title"),
        "2027-01-04 剩余 " + (mode === "replace" ? "0.1" : "0") + " 人日",
      );
      await btn("退出沉浸排期").click();
      await dialog.waitFor({ state: "hidden" });
      await btn("排期工具", page).click();
      await btn("查看历史版本", page).click();
      const entry = page
        .locator(".versionDiff article")
        .filter({ has: page.locator("b").filter({ hasText: "任务b" }) });
      const text = await entry.innerText();
      console.log({ mode, text });
      const peer = text
        .split("\n")
        .filter((s) => /^(加入|移出)批次/.test(s))
        .map((s) => s.slice(4).trim());
      assert.equal(peer.length, 2);
      if (["new", "replace"].includes(mode)) {
        const labels = await page
          .locator(".versionDiff article b")
          .allInnerTexts();
        console.log({ mode, labels });
        if (new Set(labels).size < labels.length)
          failures.push(mode + " headings");
      }
      if (peer[0] === peer[1]) failures.push(mode);
      assert.equal((await read()).revision, 3);
    },
  );
assert.deepEqual(failures, []);
