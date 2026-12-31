import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const failures = [];
for (const typed of [null, "2027-01-18", ""])
  for (const prefix of ["assign", "move"])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[2].predecessors = [{ id: "ext", lag: 0 }];
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            { ...p.rootTasks[0], id: "ext", owner: "p2", start: "2027-01-29" },
            {
              ...p.rootTasks[0],
              id: "ext2",
              owner: "p2",
              start: p.from,
              days: 0.35,
              rate: 0.35,
            },
          ],
        });
      },
      async ({ row, btn, dialog, page, read, rebase }) => {
        let pending;
        await page.route("**/api/plan", (route) => {
          const req = route.request();
          if (req.postDataJSON().op === "save" && !pending) {
            pending = { url: req.url(), data: req.postDataJSON() };
            return route.abort("failed");
          }
          return route.continue();
        });
        const focus = (id) => row(id).locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        const placeC = async () => {
          await focus("c");
          await btn("确认落位").click();
        };
        await row("a").locator(".studioPick").click();
        await row("c")
          .locator(".studioPick")
          .click({ modifiers: ["Meta"] });
        await btn("分给周宁").click();
        if (prefix === "move") await placeC();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.locator("[data-save-pending=true]").waitFor();
        await page.keyboard.press("Escape");
        if (prefix === "assign") await placeC();
        await focus("a");
        if (typed !== null) await field.fill(typed);
        await btn("单项操作").click();
        await btn("清除本项日期与人选，保留依赖").click();
        const response = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(response.status(), 200);
        await rebase();
        await btn("撤销").click();
        await focus("a");
        const proposed = await field.inputValue();
        assert.equal(await btn("确认落位").isEnabled(), !!proposed);
        if (!proposed) await field.fill("2027-01-21");
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const latest = await read();
        const [a, , c] = latest.data.projects[0].rootTasks;
        const profile = schedule(a, latest.data.calendar).slots.map(
          (s) => s.load,
        );
        console.log({
          typed,
          prefix,
          proposed,
          saved: a.start,
          c: c.start,
          profile,
        });
        assert.equal(latest.revision, 4);
        assert.equal(c.start, "2027-02-01");
        if (
          proposed !== (typed ?? "2027-01-04") ||
          a.start !== (proposed || "2027-01-21")
        )
          failures.push({ typed, prefix });
        else assert.deepEqual(profile, typed === null ? [0.65, 0.35] : [1]);
      },
    );
assert.deepEqual(failures, []);
