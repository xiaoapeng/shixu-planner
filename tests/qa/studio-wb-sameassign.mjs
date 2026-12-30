import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
for (const owner of ["p0", "p2"])
  await studio(
    () => {},
    async ({ btn, row, dialog, read, save, rebase, order }) => {
      await row("a").locator(".studioPick").click();
      await btn("分给周宁").click();
      await row("c").locator(".studioRank").press("ArrowDown");
      const latest = await read(),
        p = latest.data.projects[0];
      p.rootTasks[0].owner = owner;
      p.studio = { order: ["a", "b", "c", "d"], fixed: [], batches: [["a"]] };
      await save(latest.data);
      await rebase();
      console.log(owner, (await dialog.innerText()).slice(-188));
      if (owner === "p0") {
        assert.equal(await btn("预览更改").isEnabled(), false);
        return;
      }
      assert.equal(
        await btn("预览更改").isEnabled(),
        true,
        "相同负责人、日期和批次已落库，后续 C 调序应保留",
      );
      assert.deepEqual(await order(), ["a", "b", "d", "c"]);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await btn("确认保存").waitFor({ state: "hidden" });
      const after = (await read()).data.projects[0];
      assert.equal(after.rootTasks[0].owner, "p2");
      assert.deepEqual(after.studio.order, ["a", "b", "d", "c"]);
    },
  );
