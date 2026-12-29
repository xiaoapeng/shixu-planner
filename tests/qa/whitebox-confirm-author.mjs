import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
for (const other of [false, true])
  await withGroup(async ({ page, read, api, seed, group, url }) => {
    await seed(sample());
    const guest = await page.context().browser().newPage();
    const { code } = await api("invite", {
      group,
      revision: (await read()).revision,
    });
    const registered = await guest.request.post(url + "/member", {
      headers: { origin: url },
      form: {
        mode: "register",
        code,
        name: "协作者",
        password: crypto.randomUUID(),
      },
      maxRedirects: 0,
    });
    assert.equal(registered.status(), 303);
    const admin = await read(),
      id = admin.members.find((m) => m.name === "协作者").id;
    await api("grant", {
      group,
      revision: admin.revision,
      id,
      projects: ["alpha"],
    });
    const start = await read();
    const target =
      url +
      "/?" +
      new URLSearchParams({ group, project: "alpha", view: "tree" });
    const edit = async (pg) => {
      await pg.goto(target);
      await pg.locator('[data-tree-id="at0"] .childName').click();
      await pg
        .getByRole("dialog")
        .locator('input[maxlength="80"]')
        .first()
        .fill("共同决定的新标题");
    };
    await edit(page);
    if (other) await edit(guest);
    const save = (pg) =>
      pg
        .getByRole("dialog")
        .getByRole("button", { name: "保存", exact: true })
        .click();
    let calls = 0;
    await page.route("**/api/plan", async (route) => {
      if (route.request().postDataJSON()?.op !== "save")
        return route.continue();
      calls++;
      if (other) {
        await save(guest);
        await guest.getByRole("dialog").waitFor({ state: "hidden" });
      } else assert.equal((await route.fetch()).status(), 200);
      return route.abort("failed");
    });
    await save(page);
    await page.waitForFunction(
      () =>
        !document.querySelector("dialog[open]") ||
        document.querySelector(".saveFailure"),
    );
    const after = await read();
    const toast = await page
      .locator(".toast")
      .innerText()
      .catch(() => "");
    const undo = await page
      .getByRole("button", { name: "撤销", exact: true })
      .isVisible();
    console.log({
      other,
      author: after.history[0].by,
      viewer: after.me.name,
      toast,
      undo,
      calls,
    });
    assert.equal(after.revision, start.revision + 1);
    assert.equal(calls, 1);
    assert.equal(after.history[0].by, other ? "协作者" : after.me.name);
    if (undo === other || (other && toast.includes("已保存")))
      process.exitCode = 1;
    await guest.close();
  });
