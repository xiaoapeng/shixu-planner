import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.freezeUntil = "2027-01-05";
    p.overheads = [
      {
        id: "duty",
        name: "联调例会",
        owner: "p1",
        mode: "rate",
        scope: "custom",
        from: "2027-01-04",
        to: "2027-01-06",
        rate: 0.2,
      },
    ];
  },
  async ({ btn, page, read, dialog }) => {
    const initial = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("项目人力", page).click();
    await btn("公共投入", page).click();
    await btn("联调例会", page).click();
    const editor = page.locator("dialog[open]");
    const rate = editor.getByLabel("每日投入率（%）");
    await rate.fill("30");
    await rate.blur();
    const messages = [],
      responses = [];
    page.on("dialog", async (d) => {
      messages.push(d.message());
      console.log(d.message());
      await d.accept();
    });
    page.on("response", (r) => {
      if (
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save"
      )
        responses.push(r.status());
    });
    await btn("保存", editor).click();
    await page
      .getByText(/已冻结至/)
      .first()
      .waitFor();
    console.log(responses, await rate.inputValue());
    assert.deepEqual(await read(), initial);
    assert.equal(await rate.inputValue(), "30");
    assert.equal(messages.length, 0);
    assert.deepEqual(responses, []);

    // Correct the rate without closing the editor. Extending the reservation
    // past the freeze must not trigger an irreversible-save warning either.
    await rate.fill("20");
    await rate.blur();
    await editor.getByLabel("结束日期").fill("2027-01-07");
    await btn("保存", editor).click();
    await editor.waitFor({ state: "hidden" });
    const saved = await read();
    assert.deepEqual(messages, []);
    assert.deepEqual(responses, [200]);
    assert.equal(saved.revision, initial.revision + 1);
    assert.deepEqual(saved.data.projects[0].overheads, [
      { ...initial.data.projects[0].overheads[0], to: "2027-01-07" },
    ]);
  },
  "2027-01-01",
);
