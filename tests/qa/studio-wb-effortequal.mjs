import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const path of ["rank", "place"]) {
  if (process.env.STUDIO_EQUAL_PATH && path !== process.env.STUDIO_EQUAL_PATH)
    continue;
  for (const remote of [0, 1, 2, 3]) {
    const place = path === "place";
    const target = place ? 2 : 3;
    const other = [target, 1, place ? 3 : 4, 2][remote];
    if (place && remote === 3) continue;
    await studio(
      (p) => {
        p.rootTasks[0].owner = "p2";
        p.studio = { order: [..."abcd"], batches: [], fixed: [] };
      },
      async ({ btn, row, dialog, read, save, rebase }) => {
        const change = async (days) => {
          await row("a").locator(".studioName").click();
          await btn("单项操作").click();
          await btn("改工作量").click();
          await dialog
            .getByRole("spinbutton", { name: /工作量（人日）/ })
            .fill(String(days));
          await btn("应用").click();
        };
        await change(2);
        if (place) {
          await dialog.getByLabel("批次起点").fill("2027-01-29");
          await btn("确认落位").click();
        } else {
          await change(3);
          await row("c").locator(".studioRank").press("ArrowDown");
        }
        const next = (await read()).data;
        next.projects[0].rootTasks[0].days = other;
        next.projects[0].name += "异端";
        await save(next);
        await rebase();
        const state = await read();
        assert.equal(state.revision, 3);
        assert.deepEqual(state.data, next);
        const msg = await dialog
          .locator(".studioPanel.rebase [role=alert]")
          .allInnerTexts();
        console.log({ path, other, msg });
        if (msg.length) {
          if (other === target || other === 1)
            failures.push({ path, other, msg });
          return;
        }
        assert.ok(
          other === target || other === 1,
          "异端估算不同或只等于中间步骤时必须先核对",
        );
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const { data, revision } = await read();
        assert.equal(revision, 4);
        const p = data.projects[0];
        assert.equal(p.name, next.projects[0].name);
        assert.equal(p.rootTasks[0].days, target);
        assert.equal(p.rootTasks[0].start, place ? "2027-01-29" : "");
        assert.deepEqual(p.studio.order, [...(place ? "abcd" : "abdc")]);
      },
    );
  }
}
assert.deepEqual(failures, []);
