import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
const failures = [];
for (const mode of [
  "key",
  "replace",
  "equivalent",
  "insert",
  ...(process.env.WB_IME === "1" ? ["ime"] : []),
])
  await withGroup(async ({ page, url, group, read, api, seed }) => {
    const data = sample();
    await seed(data);
    const { revision, me } = await read();
    await api("bind", { group, revision, account: me.id, person: "p2" });
    await page.goto(
      url +
        "/?" +
        new URLSearchParams({ group, project: "alpha", view: "mine" }),
    );
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn("全部").click();
    await page
      .locator(".mineEntry")
      .filter({ hasText: "设备注册服务" })
      .click();
    await page.locator(".workLedger summary").click();
    const value = page.getByLabel("实际人日");

    const before = await read();
    await value.fill(
      mode === "replace" ? "0x5" : mode === "equivalent" ? "0.5" : "05",
    );
    await value.press("ArrowLeft");
    if (mode === "replace" || mode === "equivalent")
      await value.press("Shift+ArrowLeft");
    if (mode === "ime") {
      const session = await page.context().newCDPSession(page);
      await session.send("Input.imeSetComposition", {
        text: "，",
        selectionStart: 1,
        selectionEnd: 1,
      });
      await session.send("Input.insertText", { text: "，" });
    } else if (mode === "insert") await page.keyboard.insertText("，");
    else await value.press(",");
    const cursor = await value.evaluate((e) => [
      e.value,
      e.selectionStart,
      e.selectionEnd,
    ]);
    await value.press("2");
    const input = await value.inputValue();
    if (input !== "0.25" || cursor[1] !== 2 || cursor[2] !== 2)
      failures.push(mode);
    console.log({ mode, cursor, input });
    assert.equal((await read()).revision, before.revision);
    if (!(await btn("确认实际投入").isEnabled())) {
      if (!failures.includes(mode)) failures.push(mode);
      return;
    }
    const done = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "logEffort",
    );
    await btn("确认实际投入").click();
    assert.equal((await done).status(), 200);
    const after = await read();
    assert.equal(after.revision, before.revision + 1);
    const saved = after.work.ledger.find((x) => x.task === "et0").days;
    console.log("实际人日", saved);
    if (saved !== 0.25 && !failures.includes(mode)) failures.push(mode);
  });
assert.deepEqual(failures, []);
