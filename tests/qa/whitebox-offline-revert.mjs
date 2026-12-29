import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const concurrent of [false, true])
  for (const fresh of [false, true])
    await withGroup(async ({ page, seed, read, group, url }) => {
      await seed(sample());
      const rev = (await read()).revision;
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
      const dlg = page.getByRole("dialog");
      const title = dlg.locator('input[maxlength="80"]').first();
      const field = fresh ? dlg.getByLabel("默认投入 / 日") : title;
      const original = await field.inputValue();
      await title.fill("确认响应中断测试");
      if (fresh) await field.fill("0.4");
      const held = Promise.withResolvers();
      let once = true,
        lostRead = false;
      await page.route("**/api/plan", async (route) => {
        const op = route.request().postDataJSON()?.op;
        if (!once && !lostRead && op === "read") {
          lostRead = true;
          return route.abort("failed");
        }
        if (lostRead && ["poll", "read"].includes(op)) await held.promise;
        if (op !== "save" || !once) return route.continue();
        once = false;
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        return route.abort("failed");
      });
      await dlg.getByRole("button", { name: "保存", exact: true }).click();
      try {
        await dlg.locator(".saveFailure").waitFor();
        await field.fill(original);
        await field.blur();
        if (concurrent) {
          const newer = (await read()).data;
          newer.projects[0].name += "额外编辑";
          await seed(newer);
        }
        assert.equal(await field.inputValue(), original);
      } finally {
        held.resolve();
      }
      await page
        .locator("[data-tree-id] .childName")
        .filter({ hasText: "确认响应中断测试" })
        .first()
        .waitFor({ state: "attached", timeout: 18000 });
      assert.equal((await read()).revision, rev + 1 + Number(concurrent));
      if (fresh && concurrent) {
        const verify = dlg.getByRole("button", { name: "核对已保存的特性" });
        if (await verify.count()) await verify.click();
      }
      const after = await field.inputValue();
      console.log({
        fresh,
        concurrent,
        original,
        after,
        dirty: await dlg.locator("[data-draft]").count(),
        conflict: await dlg
          .getByRole("button", { name: /保留我的修改/ })
          .count(),
      });
      assert.equal(after, original);
      assert.ok(await dlg.locator("[data-draft]").count());
      const keep = dlg.getByRole("button", { name: /保留我的修改/ }).first();
      if (await keep.count()) await keep.click();
      await dlg.getByRole("button", { name: "保存", exact: true }).click();
      await dlg.waitFor({ state: "hidden" });
      const result = await read();
      assert.equal(result.revision, rev + 2 + Number(concurrent));
      const p = result.data.projects[0];
      if (concurrent) assert.match(p.name, /额外编辑$/);
      if (fresh) {
        const created = p.rootTasks.filter(
          (t) => t.name === "确认响应中断测试",
        );
        assert.equal(created.length, 1);
        assert.equal(created[0].rate, Number(original));
      } else
        assert.equal(
          p.features.flatMap((f) => f.tasks).find((t) => t.id === "at0").name,
          original,
        );
    });
