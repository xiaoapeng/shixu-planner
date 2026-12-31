import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

const failed = [];
for (const mode of ["ctrl", "shift", "keys", "shift-save"])
  await studio(
    (p) => {
      p.rootTasks[1].owner = p.rootTasks[2].owner = "p0";
      if (mode === "keys")
        p.rootTasks.push({ ...p.rootTasks[3], id: "e", name: "任务e" });
      p.studio = {
        order: p.rootTasks.map((t) => t.id),
        batches: [["b", "c"]],
        fixed: [],
      };
    },
    async ({ row, btn, dialog, read }) => {
      const pick = (id) => row(id).locator(".studioPick");
      await pick("a").click();
      await row("b").locator(".studioOwner").click();
      const panel = dialog.locator(".studioAssign");
      assert.match(await panel.innerText(), /2 项 · 2 人日/);
      if (mode === "keys") await pick("d").press("Shift+ArrowDown");
      else
        await pick("d").click({
          modifiers: [
            mode === "ctrl"
              ? process.platform === "darwin"
                ? "Meta"
                : "Control"
              : "Shift",
          ],
        });
      const ids = await dialog
        .locator('.studioRow:has(.studioPick[aria-pressed="true"])')
        .evaluateAll((rows) => rows.map((r) => r.dataset.studioTask));
      console.log({ mode, ids });
      if (ids.join("") !== (mode === "keys" ? "de" : "d"))
        failed.push({ mode, ids });
      if (mode === "shift-save") {
        await btn("分给周宁").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const { data, revision } = await read();
        const owners = data.projects[0].rootTasks.map((t) => t.owner);
        console.log({ revision, owners });
        assert.equal(revision, 3);
        assert.deepEqual(data.projects[0].studio.batches, [["b", "c"]]);
        assert.deepEqual(owners, ["", "p0", "p0", "p2"]);
      }
    },
  );
assert.deepEqual(failed, []);
