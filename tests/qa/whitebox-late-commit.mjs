import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const fresh of [false, true])
  for (const revert of [false, true])
    for (const timing of (process.env.WB_LATE || "before between after").split(
      " ",
    ))
      await withGroup(async ({ seed, page, group, read, url }) => {
        await seed(sample());
        const v = (await read()).revision;
        await page.goto(
          url +
            "/?" +
            new URLSearchParams({ group, project: "alpha", view: "tree" }),
        );
        if (fresh)
          await page
            .getByRole("button", { name: "新建特性", exact: true })
            .click();
        else await page.locator('[data-tree-id="at0"] .childName').click();
        const dlg = page.getByRole("dialog"),
          title = dlg.locator('input[maxlength="80"]').first(),
          field = fresh ? dlg.getByLabel("默认投入 / 日") : title,
          save = dlg.getByRole("button", { name: "保存", exact: true });
        const original = await field.inputValue();
        await title.fill("第一笔");
        if (fresh) await field.fill("0.35");
        let prior,
          reads = 0,
          writes = 0,
          lateResult = 0;
        const gate = Promise.withResolvers();
        async function commit() {
          const r = await page.request.post(url + "/api/plan", {
            headers: { origin: url, "x-shixu": "1" },
            data: prior,
          });
          lateResult = r.status();
        }
        await page.route("**/api/plan", async (r) => {
          const data = r.request().postDataJSON();
          if (data.op === "poll" && prior) await gate.promise;
          if (data.op === "read" && prior) {
            reads++;
            if (reads === 1 || (reads === 3 && timing === "lostTwice"))
              return r.abort("failed");
          }
          if (data.op === "save") {
            writes++;
            if (!prior) {
              prior = data;
              return r.abort("failed");
            }
            if (writes === 2 && timing === "between") await commit();
            if (
              writes === 2 &&
              ["lostTwice", "readUnchanged", "readFirst"].includes(timing)
            ) {
              if (timing === "readFirst") await commit();
              return r.abort("failed");
            }
          }
          await r.continue();
        });
        const next = revert ? original : fresh ? "0.55" : "第二笔";
        try {
          await save.click();
          await dlg.locator(".saveFailure").waitFor();
          await field.fill(next);
          await field.blur();
          if (timing === "before") await commit();
          const enabled = await save.isEnabled();
          if (enabled) await save.click();
          else if (!lateResult) await commit();
          await page.waitForTimeout(450);
          if (!lateResult) await commit();
          if (process.env.WB_EXTRA === "1") {
            const newer = (await read()).data;
            newer.projects[0].name += "他端更新";
            await seed(newer);
          }
        } finally {
          gate.resolve();
        }
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.waitForTimeout(600);
        const latest = await read();
        const actual = () =>
          fresh
            ? latest.data.projects[0].rootTasks
                .filter((t) => t.name === "第一笔")
                .map((t) => String(t.rate))
            : latest.data.projects[0].features
                .flatMap((f) => f.tasks)
                .filter((t) => t.id === "at0")
                .map((t) => t.name);
        assert.equal(actual().length, 1);
        const visible = await dlg.isVisible(),
          verify = dlg.getByRole("button", { name: "核对已保存的特性" });
        if (await verify.count()) await verify.click();
        const draft =
          visible && (await field.count()) ? await field.inputValue() : null;
        console.log({
          fresh,
          revert,
          timing,
          lateResult,
          writes,
          reads,
          visible,
          original,
          next,
          draft,
          stored: actual()[0],
          rev: latest.revision - v,
        });
        if (actual()[0] !== next && draft !== next) process.exitCode = 1;
        assert.equal(
          latest.revision,
          v + 1 + Number(process.env.WB_EXTRA === "1"),
        );
      });
