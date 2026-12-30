import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const next of ["acbd", "adcb", "abcd"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[3], id: "ext", owner: "p2", start: "2027-01-29" },
        ],
      });
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ read, dialog, row, btn, save, rebase }) => {
      const focus = (id) => row(id).locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      await row("a").locator(".studioPick").click();
      await row("c")
        .locator(".studioPick")
        .click({ modifiers: ["Meta"] });
      await btn("分给周宁").click();
      await focus("a");
      await field.fill("2027-01-29");
      await focus("c");
      await field.fill("2027-01-13");
      const remote = (await read()).data;
      remote.projects[0].studio.order = [...next];
      remote.projects[1].name += "改名";
      await save(remote);
      const latest = await read();
      await rebase();
      if (!(await btn("预览更改").isEnabled())) {
        const text = await dialog.locator(".studioPanelBody").innerText();
        console.log({ next, text });
        assert.equal(next, "acbd");
        assert.match(text, /批次|重新选择|划选/);
        assert.equal((await read()).revision, latest.revision);
        return;
      }
      await focus("a");
      const start = await field.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const after = await read();
      assert.deepEqual(after.data.projects[1], latest.data.projects[1]);
      const p = after.data.projects[0];
      const [a, , c] = p.rootTasks;
      console.log({
        next,
        start,
        batches: p.studio.batches,
        a: a.start,
        c: c.start,
      });
      if (start !== "2027-01-29" || a.start !== "2027-02-01" || c.start)
        failed.push(next);
    },
  );
assert.deepEqual(failed, []);
