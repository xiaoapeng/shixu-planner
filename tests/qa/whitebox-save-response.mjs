import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const loss of ["before", "response", "body", "readback", "concurrent"])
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
      await title.fill("确认响应中断测试");
      const held = Promise.withResolvers();
      let once = true,
        lostRead = false;
      await page.route("**/api/plan", async (route) => {
        if (
          ["readback", "concurrent"].includes(loss) &&
          !once &&
          !lostRead &&
          route.request().postDataJSON()?.op === "read"
        ) {
          lostRead = true;
          return route.abort("failed");
        }
        if (
          loss === "concurrent" &&
          lostRead &&
          ["poll", "read"].includes(route.request().postDataJSON()?.op)
        )
          await held.promise;
        if (route.request().postDataJSON()?.op !== "save" || !once)
          return route.continue();
        once = false;
        if (loss === "before") return route.abort("failed");
        const r = await route.fetch();
        assert.equal(r.status(), 200);
        if (loss === "body")
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: '{"data":',
          });
        await route.abort("failed");
      });
      const save = dlg.getByRole("button", { name: "保存", exact: true });
      await save.click();
      if (loss === "concurrent") {
        try {
          await dlg.locator(".saveFailure").waitFor();
          await title.fill("断网后继续输入");
          const newer = (await read()).data;
          newer.projects[0].name += "额外编辑";
          await seed(newer);
        } finally {
          held.resolve();
        }
      }
      if (loss === "before") {
        await dlg.locator(".saveFailure").waitFor();
        assert.equal((await read()).revision, rev);
        assert.equal(await title.inputValue(), "确认响应中断测试");
        await save.click();
        await dlg.waitFor({ state: "hidden" });
      }
      await page
        .locator("[data-tree-id] .childName")
        .filter({ hasText: "确认响应中断测试" })
        .first()
        .waitFor({ state: "attached", timeout: 18000 });
      if (loss === "readback") assert.ok(lostRead);
      const stored = await read();
      if (loss === "concurrent") {
        assert.equal(stored.revision, rev + 2);
        assert.equal(await title.inputValue(), "断网后继续输入");
        if (fresh) {
          assert.ok(await save.isDisabled());
          await dlg.getByRole("button", { name: "核对已保存的特性" }).click();
        }
        const keep = dlg.getByRole("button", { name: /保留我的修改/ }).first();
        if (await keep.count()) await keep.click();
        assert.ok(await save.isEnabled());
        await save.click();
        await page.waitForFunction(
          () =>
            !document.querySelector("dialog[open]") ||
            document
              .querySelector(".saveFailure")
              ?.textContent.includes("新节点编号"),
        );
        const result = await read();
        console.log(
          loss,
          fresh,
          result.revision,
          await dlg.locator(".saveFailure").allTextContents(),
        );
        assert.match(result.data.projects[0].name, /额外编辑$/);
        assert.equal(result.revision, rev + 3);
        assert.ok(JSON.stringify(result.data).includes("断网后继续输入"));
        assert.ok(!JSON.stringify(result.data).includes("确认响应中断测试"));
        return;
      }
      assert.equal(stored.revision, rev + 1);
      console.log(loss, fresh, rev, stored.revision);
      if (!(await dlg.count())) return;
      const warning = await dlg.locator(".saveFailure").allTextContents();
      console.log(fresh, rev, stored.revision, warning);
      if (await save.isEnabled()) {
        await save.click();
        await page.waitForFunction(
          () =>
            !document.querySelector("dialog[open]") ||
            document
              .querySelector("dialog .saveFailure")
              ?.textContent.includes("新节点编号") ||
            (!!document.querySelector("dialog .saveFailure") &&
              !document.querySelector("dialog button.primary:disabled")),
          undefined,
          { timeout: 3000 },
        );
      }
      const latest = await read();
      console.log(
        "重试后",
        latest.revision,
        await dlg.count(),
        await dlg.locator(".saveFailure").allTextContents(),
      );
      assert.deepEqual(latest.data, stored.data);
      if (
        latest.revision !== stored.revision ||
        warning.some((t) => t.includes("保存失败")) ||
        (await dlg.locator(".saveFailure").allTextContents()).some((t) =>
          t.includes("新节点编号"),
        )
      )
        process.exitCode = 1;
    });
