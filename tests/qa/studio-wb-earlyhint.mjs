import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const failures = [];
for (const reason of ["regular", "freeze", "remote", "project", "past"]) {
  const past = reason === "past",
    chosen = past ? "2026-12-29" : "2027-01-04",
    next = past ? "2026-12-30" : "2027-01-11";
  await studio(
    (p, data) => {
      p.from = reason === "project" ? next : chosen;
      if (reason === "freeze") p.freezeUntil = "2027-01-08";
      Object.assign(p.rootTasks[0], { owner: "p0", days: 0.4 });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        from: chosen,
        freezeUntil: undefined,
        rootTasks: [
          {
            ...p.rootTasks[2],
            id: "ext",
            owner: "p2",
            start: next,
            days: 0.63,
            rate: 0.63,
          },
        ],
      });
    },
    async ({ row, btn, read, save, dialog, rebase, page, openStudio }) => {
      const focus = () => row("a").locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      await focus();
      await field.fill("");
      await field.fill(chosen);
      if (reason === "remote") {
        await row("c").locator(".studioRank").press("ArrowDown");
        const data = (await read()).data;
        data.projects[0].freezeUntil = "2027-01-08";
        await save(data);
        await rebase();
        await focus();
      }
      assert.equal(await field.inputValue(), chosen);
      await row("a").locator(".studioOwner").click();
      const pick = btn("分给周宁");
      await pick.getByText(/预计/).waitFor();
      const info = (await dialog.locator(".studioPanelBody").innerText())
        .split("\n")
        .find((t) => t.includes("余量"));
      const label = await pick.innerText();
      await pick.click();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await focus();
      const latest = await read();
      const slots = schedule(
        latest.data.projects[0].rootTasks[0],
        latest.data.calendar,
      ).slots;
      console.log({ reason, chosen, info, label, slots });
      assert.equal(slots[0].day, reason === "regular" ? chosen : next);
      if (
        !info.includes(slots[0].day) ||
        !label.includes(reason === "regular" ? "余 1 人日" : "余 0.37 人日")
      )
        failures.push(reason);
    },
  );
}
assert.deepEqual(failures, []);
