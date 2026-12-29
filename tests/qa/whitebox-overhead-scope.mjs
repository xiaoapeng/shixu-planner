import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const target of ["rate", "fixed", "phases"])
  for (const scope of ["project", "phase", "custom"])
    await withGroup(async ({ page, seed, read, url, group }) => {
      const data = sample(),
        p = data.projects[0];
      p.overheads = [
        {
          id: "cost-a",
          name: "例会核查",
          owner: "p0",
          ...(target === "fixed"
            ? { mode: "fixed", days: 1.5 }
            : { mode: "rate", rate: 0.2 }),
          scope,
          ...(scope === "phase"
            ? { phaseId: p.phases.at(-1).id }
            : scope === "custom"
              ? { from: "2027-01-04", to: "2027-01-08" }
              : {}),
        },
      ];
      await seed(data);
      await page.goto(
        url +
          "/?" +
          new URLSearchParams({ group, project: p.id, view: "effort" }),
      );
      const btn = (name) => page.getByRole("button", { name, exact: true });
      await btn("公共投入").click();
      const row = page.getByText("例会核查", { exact: true }).first();
      await row.click();
      const d = page.getByRole("dialog"),
        mode = d.getByLabel("投入方式"),
        range = d.getByLabel("覆盖范围");
      const before = await d.locator(".overheadPreview").innerText();
      assert.equal(await range.inputValue(), scope);
      await mode.selectOption("phases");
      assert.equal(await range.inputValue(), "project");
      if (target !== "phases") {
        await mode.selectOption(target);
        await btn("撤销公共投入调整").click();
        assert.equal(await mode.inputValue(), "phases");
        await btn("重做公共投入调整").click();
      }
      const after = await d.locator(".overheadPreview").innerText();
      console.log(
        scope,
        await range.inputValue(),
        before.slice(0, 70),
        after.slice(0, 70),
      );
      await d.getByLabel("事项名称").fill("改名核对");
      await d.getByRole("button", { name: "保存", exact: true }).click();
      await d.waitFor({ state: "hidden" });
      const out = (await read()).data.projects[0].overheads.find(
        (v) => v.id === "cost-a",
      );
      console.log(out);
      assert.equal(out.name, "改名核对");
      if (target !== "phases") {
        assert.deepEqual(out, { ...p.overheads[0], name: "改名核对" });
        assert.equal(before, after);
      } else {
        assert.equal(out.scope, "project");
        assert.equal(out.mode, "phases");
        for (const k of ["from", "to", "phaseId"]) assert.ok(!(k in out));
      }
    });
