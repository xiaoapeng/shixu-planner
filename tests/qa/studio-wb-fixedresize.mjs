import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fri = "2027-01-29",
  sat = "2027-01-30",
  sun = "2027-01-31",
  mon = "2027-02-01";
const failures = [];
for (const change of process.env.STUDIO_RESIZE_CONTROLS
  ? ["swap", "owner", "rate", "range", "remove"]
  : ["makeup"])
  for (const to of change === "makeup" ? [fri, sun] : [sun])
    for (const action of ["extend", "rate", "person"])
      await studio(
        (p, data) => {
          p.from = fri;
          Object.assign(p.rootTasks[0], {
            owner: "p2",
            start: fri,
            days: 0.4,
            rate: 0.4,
          });
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            rootTasks: [
              {
                ...p.rootTasks[0],
                id: "ext",
                start: sat,
                owner: action === "person" ? "p0" : "p2",
                days: 0.61,
                rate: 0.61,
              },
            ],
          });
          p.studio = {
            order: [..."abcd"],
            batches: [],
            fixed: [{ id: "a", from: fri, to, rate: 0.4 }],
          };
        },
        async ({ row, dialog, btn, save, read, rebase, openStudio, page }) => {
          await row("a").locator(".studioFixed").click();
          if (process.env.STUDIO_RECREATE_FIXED) {
            await btn("退回待分配").click();
            await row("a").locator(".studioOwner").click();
            await btn("设为固定投入").click();
            await dialog.getByLabel("固定投入负责人").selectOption("p2");
            await dialog.getByLabel("固定开始日期").fill(fri);
            await dialog.getByLabel("固定结束日期").fill(to);
            await dialog.getByLabel("每工作日投入（人日）").fill("0.4");
          }
          if (action === "extend")
            await dialog.getByLabel("固定结束日期").fill(mon);
          if (action === "rate")
            await dialog.getByLabel("每工作日投入（人日）").fill("0.39");
          if (action === "person")
            await dialog.getByLabel("固定投入负责人").selectOption("p0");
          await btn("应用固定投入").click();
          const data = (await read()).data;
          data.calendar[sat] = true;
          const candidate = data.projects[0],
            edit = candidate.rootTasks[0];
          const conflict = !["makeup", "swap"].includes(change);
          if (change === "swap") data.calendar[fri] = false;
          if (change === "owner") edit.owner = "p3";
          if (change === "rate") {
            candidate.studio.fixed[0].rate = edit.rate = 0.2;
            edit.days = 0.4;
          }
          if (change === "range") {
            candidate.studio.fixed[0].to = sat;
            edit.days = 0.8;
          }
          if (change === "remove") candidate.studio.fixed = [];
          await save(data);
          await rebase();
          const remote = await read();
          const original = remote.data.projects[0];
          const count = to === fri || change === "swap" ? 1 : 2;
          if (!conflict) assert.equal(original.rootTasks[0].days, 0.4 * count);
          if (!conflict) assert.equal(original.studio.fixed[0].to, to);
          if (!(await btn("预览更改").isEnabled())) {
            const error = await dialog
              .locator('.studioPanelBody [role="alert"]')
              .innerText();
            console.log({ change, to, action, error });
            assert.equal(remote.revision, 3);
            assert.match(error, conflict ? /第 1 步/ : /第 [12] 步/);
            if (conflict) return;
            failures.push([to, action]);
            return;
          }
          assert.ok(!conflict, change);
          await btn("预览更改").click();
          const summary = dialog.locator(".studioExistingRisks summary");
          if (action === "extend" && to === sun) {
            await summary.waitFor();
            assert.match(await summary.innerText(), /已有风险 1 项/);
            await summary.click();
          }
          const preview = await dialog.locator(".studioPanelBody").innerText();
          const overload =
            action !== "rate" && (action === "extend" || to === sun);
          assert.equal(
            preview.includes(sat + " 超出 0.01 人日"),
            overload,
            preview,
          );
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const latest = await read(),
            t = latest.data.projects[0].rootTasks[0];
          console.log({ to, action, days: t.days });
          assert.equal(latest.revision, 4);
          assert.deepEqual(latest.data.projects[1], remote.data.projects[1]);
          assert.equal(
            t.days,
            action === "extend"
              ? change === "swap"
                ? 0.8
                : 1.2
              : (action === "rate" ? 0.39 : 0.4) * count,
          );
          assert.equal(t.owner, action === "person" ? "p0" : "p2");
        },
      );
assert.deepEqual(failures, []);
