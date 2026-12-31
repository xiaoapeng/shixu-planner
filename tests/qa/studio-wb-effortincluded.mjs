import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const peer = process.env.STUDIO_INCLUDED_BOTH === "guard";
const incoming = process.env.STUDIO_INCLUDED_BOTH === "incoming";
const both = incoming || peer || process.env.STUDIO_INCLUDED_BOTH === "1";
const guard = process.env.STUDIO_INCLUDED_GUARD === "1";
for (const path of incoming && guard
  ? ["intermediate", "curve", "rate"]
  : peer
    ? ["rate", "curve", "split"]
    : guard
      ? ["occupied", "intermediate", "owner"]
      : ["b", "ab", "dated"])
  await studio(
    (p) => {
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
      p.rootTasks[0].owner = "p2";
      if (path === "dated" || path === "occupied")
        p.rootTasks[0].start = "2027-01-29";
      if (path === "occupied")
        Object.assign(p.rootTasks[1], { start: "2027-02-02", owner: "p0" });
    },
    async ({ row, btn, dialog, read, save, rebase }) => {
      const change = async (n) => {
        await row(incoming ? "b" : "a")
          .locator(".studioName")
          .click();
        await btn(
          (await btn("单项操作").isVisible()) ? "单项操作" : "管理批次",
        ).click();
        await btn("改工作量").click();
        await dialog
          .getByRole("spinbutton", { name: /工作量（人日）/ })
          .fill(String(n));
        await btn("应用").click();
      };
      if (!incoming) await change(2);
      if (path !== "b") await row("a").locator(".studioPick").click();
      await row("b")
        .locator(".studioPick")
        .click({ modifiers: path === "b" ? [] : ["Shift"] });
      await btn("分给周宁").click();
      if (incoming) await change(2);
      await change(3);
      if (both) await row("c").locator(".studioRank").press("ArrowDown");
      const { data } = await read();
      if (both) {
        data.projects[0].rootTasks[1].owner = "p2";
        if (
          path === "ab" ||
          ((peer || (incoming && guard)) && path !== "split")
        )
          data.projects[0].studio.batches = [["a", "b"]];
        if (path === "rate") data.projects[0].rootTasks[1].rate = 0.61;
        if (path === "curve")
          data.projects[0].rootTasks[1].profile = [0.22, 0.56, 0.22];
      }
      data.projects[0].rootTasks[incoming ? 1 : 0].days =
        path === "intermediate" ? 2 : 3;
      if (path === "owner") data.projects[0].rootTasks[0].owner = "p0";
      await save(data);
      await rebase();
      const alert = await dialog
        .locator(".studioPanel.rebase [role=alert]")
        .allInnerTexts();
      console.log({ path, alert });
      if (guard || peer) {
        assert.deepEqual((await read()).data, data);
        assert.equal((await read()).revision, 3);
        const expected = incoming
          ? /第 [123] 步未完成/
          : peer
            ? /第 2 步未完成/
            : /未完成.*工作量/;
        results.push(expected.test(alert.join(" ")) ? 0 : 1);
        return;
      }
      assert.deepEqual((await read()).data, data);
      results.push(alert.length);
      if (alert.length) return;
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const next = await read();
      assert.equal(next.revision, 4);
      const p = next.data.projects[0];
      assert.deepEqual(p.rootTasks[0], data.projects[0].rootTasks[0]);
      assert.equal(p.rootTasks[1].owner, "p2");
      if (incoming) assert.deepEqual(p.rootTasks, data.projects[0].rootTasks);
      if (both) assert.deepEqual(p.studio.order, [..."abdc"]);
      assert.deepEqual(p.studio.batches, path === "ab" ? [["a", "b"]] : []);
    },
  );
assert.deepEqual(results, [0, 0, 0]);
