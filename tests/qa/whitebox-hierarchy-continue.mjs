import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const edit of [false, true])
  for (const split of [false, true])
    for (const committed of [true, false])
      await withGroup(async ({ seed, page, read, group, url }) => {
        await seed(sample());
        const before = (await read()).revision;
        await page.goto(
          url +
            "/?" +
            new URLSearchParams({ group, project: "alpha", view: "tree" }),
        );
        const row = page.locator('[data-tree-id="at0"]'),
          dlg = page.getByRole("dialog");
        const btn = (name) => dlg.getByRole("button", { name, exact: true });
        if (split) {
          await row.locator(".treeGrip").click();
          await btn("拆分").click();
          await dlg.getByLabel("第一项工作量（人日）").fill("1.25");
        } else {
          await row
            .getByRole("button", { name: "添加子项", exact: true })
            .click();
          await dlg.getByLabel("子项名称").fill("交接工作");
        }
        let writes = 0,
          lost = false;
        const gate = Promise.withResolvers();
        await page.route("**/api/plan", async (r) => {
          const op = r.request().postDataJSON()?.op;
          if (op === "save") {
            writes++;
            if (committed) assert.equal((await r.fetch()).status(), 200);
            return r.abort("failed");
          }
          if (op === "read" && writes && !lost) {
            lost = true;
            return r.abort("failed");
          }
          if (writes && ["poll", "read"].includes(op)) await gate.promise;
          await r.continue();
        });
        try {
          await btn(split ? "确认拆分" : "确认添加").click();
          await dlg.locator(".saveFailure").waitFor();
          await page.waitForTimeout(160);
          if (edit)
            await dlg
              .getByLabel(split ? "第一项工作量（人日）" : "子项名称")
              .fill(split ? "1.75" : "交接后补充");
          const msg = await dlg.innerText(),
            after = await read();
          const parts = after.data.projects[0].features
            .find((f) => f.id === "at0")
            ?.tasks.map((t) => t.days);
          console.log({
            split,
            committed,
            parts,
            errors: msg
              .split("\n")
              .filter((s) => /核对|未保存|未添加|无法确认/.test(s)),
          });
          assert.equal(after.revision, before + Number(committed));
          assert.equal(writes, 1);
          if (/未保存，请检查|未添加子项，原工作保持不变/.test(msg))
            process.exitCode = 1;
        } finally {
          gate.resolve();
        }
        if (committed && !edit)
          await dlg.waitFor({ state: "hidden", timeout: 17000 });
        else {
          if (committed)
            await page
              .getByRole("dialog", { name: "计划已更新" })
              .waitFor({ timeout: 17000 });
          else await page.waitForTimeout(350);
          const field = dlg.getByLabel(
            split ? "第一项工作量（人日）" : "子项名称",
          );
          const actual = (await field.count())
            ? await field.inputValue()
            : await dlg.innerText();
          console.log({ edit, split, committed, actual });
          if (
            !actual.includes(
              split
                ? edit
                  ? "1.75"
                  : "1.25"
                : edit
                  ? "交接后补充"
                  : "交接工作",
            )
          )
            process.exitCode = 1;
        }
        assert.equal(writes, 1);
      });
