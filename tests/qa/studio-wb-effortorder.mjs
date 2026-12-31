import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const failed = [];
const placed = process.env.STUDIO_ORDER_PLACE;
const between = process.env.STUDIO_ORDER_BETWEEN === "1";
const plain = between || process.env.STUDIO_ORDER_PLAIN === "1";
const twice = plain || process.env.STUDIO_ORDER_TWICE === "1";
const loadOnly =
  (twice && !plain && process.env.STUDIO_ORDER_SAME !== "1") ||
  !!placed ||
  process.env.STUDIO_ORDER_LOAD_ONLY === "1";
const trim = !!placed || process.env.STUDIO_ORDER_TRIM === "1";
const prior = process.env.STUDIO_ORDER_OWNER === "1";
const middle = trim ? 0.15 : 2;
const final = trim ? 0.8 : 3;
const guard = process.env.STUDIO_ORDER_GUARD === "1";
for (const path of plain
  ? ["plain"]
  : guard
    ? ["owner", "load", "curve", ...(twice ? ["intermediate"] : [])]
    : ["after", "before", "both"]) {
  await studio(
    (p, data) => {
      if (placed)
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[2],
              id: "ext",
              owner: "p2",
              start: "2027-01-29",
              days: 1.2,
              profile: [0.85, 0.35],
            },
          ],
        });
      if (trim) p.rootTasks[1].profile = [0.15, 0.65, 0.2];
      if (prior) p.rootTasks[1].owner = "p1";
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ row, btn, dialog, read, save, rebase, page, openStudio }) => {
      const change = async (days) => {
        await row("b").locator(".studioName").click();
        await btn("单项操作").click();
        await btn("改工作量").click();
        await dialog
          .getByRole("spinbutton", { name: /工作量（人日）/ })
          .fill(String(days));
        await btn("应用").click();
      };
      if (path !== "after" && !plain) await change(middle);
      await row("b")
        .locator(prior ? ".studioOwner" : ".studioPick")
        .click();
      if (twice) {
        await btn("分给林晓").click();
        if (between) await row("c").locator(".studioRank").press("ArrowDown");
        await row("b").locator(".studioOwner").click();
      }
      await btn("分给周宁").click();
      if (path === "after") await change(middle);
      if (path === "both") await change(final);
      if (placed) {
        await row("b").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill("2027-01-29");
        await btn("确认落位").click();
      }
      if (!between) await row("c").locator(".studioRank").press("ArrowDown");
      const { data } = await read();
      const b = data.projects[0].rootTasks[1];
      if (path === "owner") b.owner = twice ? "p7" : "p0";
      else if (path === "intermediate") b.owner = "p0";
      else if (!loadOnly) b.owner = "p2";
      if (!plain) b.days = path === "both" || path === "load" ? final : middle;
      if (trim && !plain) b.profile = [0.15];
      if (path === "curve") b.profile = trim ? [0.11, 0.04] : [0.75, 0.8, 0.45];
      if (placed === "more")
        Object.assign(data.projects[1].rootTasks[0], {
          profile: [0.85, 0.65],
          days: 1.5,
        });
      await save(data);
      await rebase();
      const alert = await dialog
        .locator(".studioPanel.rebase [role=alert]")
        .allInnerTexts();
      console.log({ path, alert });
      const before = await read();
      assert.equal(before.revision, 3);
      assert.deepEqual(before.data, data);
      if (guard) {
        assert.match(
          alert.join(" "),
          path === "intermediate"
            ? /第 (1|3) 步未完成.*(负责人|人选)/
            : /第 1 步未完成.*(工作量|人选|投入)/,
        );
        return;
      }
      if (alert.length) {
        failed.push(path);
        return;
      }
      if (!loadOnly) {
        await btn("撤销").click();
        assert.ok(await btn("预览更改").isDisabled());
        assert.ok(await btn("撤销").isDisabled());
        const owner = row("b").locator(".studioOwner");
        // The narrow layout shows the avatar initial. The button title
        // and the subsequent read-back identify the exact member.
        assert.equal(await owner.getAttribute("title"), "周宁");
        if (process.env.WB_MOBILE !== "1")
          assert.match(await owner.innerText(), /周宁/);
        await btn("重做").click();
      }
      if (placed) {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await btn("撤销").click();
        await btn("重做").click();
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, 4);
      if (placed) {
        const task = latest.data.projects[0].rootTasks[1],
          loads = schedule(task, latest.data.calendar).slots.map((a) => [
            a.day,
            a.load,
          ]);
        console.log({ path, loads });
        assert.equal(task.owner, "p2");
        assert.deepEqual(latest.data.projects[1], data.projects[1]);
        assert.deepEqual(
          loads,
          path !== "both"
            ? [["2027-01-29", 0.15]]
            : placed === "more"
              ? [
                  ["2027-01-29", 0.15],
                  ["2027-02-01", 0.35],
                  ["2027-02-02", 0.3],
                ]
              : [
                  ["2027-01-29", 0.15],
                  ["2027-02-01", 0.65],
                ],
        );
      } else
        assert.deepEqual(
          latest.data.projects[0].rootTasks,
          data.projects[0].rootTasks.map((t) =>
            t.id === "b" ? { ...t, owner: "p2" } : t,
          ),
        );
      assert.deepEqual(latest.data.projects[0].studio.order, [..."abdc"]);
    },
  );
}
assert.deepEqual(failed, []);
