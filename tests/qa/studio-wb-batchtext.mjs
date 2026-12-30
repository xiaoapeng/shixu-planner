import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
const history = !!process.env.STUDIO_BATCH_HISTORY;
for (const mode of history
  ? ["distinct", "list"]
  : ["distinct", "list", "slash", "none"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      const names = {
        distinct: ["开发", "测试", "联调", "上线"],
        list: ["开发、联调", "测试", "开发", "联调、测试"],
        slash: ["开发 / 联调", "开发", "联调", "上线"],
        none: ["无", "测试", "联调", "上线"],
      }[mode];
      p.rootTasks.forEach((t, i) =>
        Object.assign(t, {
          name: names[i],
          owner: "p2",
          days: 0.1,
          rate: 0.1,
          start: p.from,
        }),
      );
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[0], name: "外部", id: "ext", days: 0.6, rate: 0.6 },
        ],
      });
      if (history) {
        p.rootTasks.splice(2, 0, { ...p.rootTasks[0], id: "e", name: "持续" });
        data.projects[1].rootTasks[0].days =
          data.projects[1].rootTasks[0].rate = 0.5;
      }
      p.studio = history
        ? { order: [..."abecd"], fixed: [], batches: [["a", "b", "e"]] }
        : {
            order: [..."abcd"],
            fixed: [],
            batches:
              mode === "none" || mode === "slash" ? [["a"]] : [["a", "b"]],
          };
    },
    async ({ page, dialog, row, btn, read, openStudio }) => {
      const before = await read();
      for (const id of before.data.projects[0].studio.batches[0]) {
        await row(id).locator(".studioName").click();
        await btn("管理批次").click();
        await btn("移出批次，保留人选和日期").click();
      }
      if (mode === "slash") {
        for (const id of ["b", "c"]) {
          await row(id).locator(".studioPick").click();
          await btn("分给周宁").click();
        }
      } else if (mode !== "none") {
        await row(history ? "e" : "c")
          .locator(".studioPick")
          .click();
        await row("d")
          .locator(".studioPick")
          .click({ modifiers: ["Shift"] });
        await btn("分给周宁").click();
      }
      await btn("预览更改").click();
      const lines = (
        await dialog
          .locator(".studioDiff")
          .filter({ hasText: "联动批次" })
          .innerText()
      ).split("\n");
      console.log({ mode, lines });
      if (lines[1].slice(3) === lines[2].slice(3)) failed.push(mode);
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const latest = await read();
      assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
      assert.deepEqual(
        latest.data.projects[0].rootTasks,
        before.data.projects[0].rootTasks,
      );
      assert.deepEqual(
        latest.data.projects[0].studio.batches,
        history
          ? [["e", "c", "d"]]
          : mode === "none"
            ? []
            : mode === "slash"
              ? [["b"], ["c"]]
              : [["c", "d"]],
      );
      if (history) {
        await btn("退出沉浸排期").click();
        await dialog.waitFor({ state: "hidden" });
        await btn("排期工具", page).click();
        await btn("查看历史版本", page).click();
        const entry = page
          .locator(".versionDiff article")
          .filter({ has: page.locator("b").filter({ hasText: "持续" }) });
        const info = await entry.innerText();
        const peers = info
          .split("\n")
          .filter((s) => /^(移出|加入)批次/.test(s))
          .map((s) => s.slice(4).trim());
        console.log({ mode, peers });
        assert.equal(peers.length, 2);
        if (peers[0] === peers[1]) failed.push("history " + mode);
      }
    },
  );
assert.deepEqual(failed, []);
