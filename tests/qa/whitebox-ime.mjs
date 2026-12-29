import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ page, url, group, read, api, seed }) => {
  const data = sample();
  await seed(data);
  const { revision, me } = await read();
  await api("bind", { group, revision, account: me.id, person: "p2" });
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "mine" }),
  );
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await btn("全部").click();
  await page.locator(".mineEntry").filter({ hasText: "设备注册服务" }).click();
  await page.locator(".workLedger summary").click();
  const value = page.getByLabel("实际人日");
  await value.focus();
  const cdp = await page.context().newCDPSession(page);
  const before = await read();
  const event = page.waitForEvent("console", (m) =>
    m.text().startsWith("Enter composing"),
  );
  await value.evaluate((el) =>
    el.addEventListener(
      "keydown",
      (e) => console.log("Enter composing", e.isComposing, e.isTrusted),
      { once: true },
    ),
  );
  await cdp.send("Input.imeSetComposition", {
    text: "0.65",
    selectionStart: 4,
    selectionEnd: 4,
  });
  assert.equal(await value.inputValue(), "0.65");
  const response = page
    .waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "logEffort",
      { timeout: 1800 },
    )
    .catch(() => null);
  await page.keyboard.press("Enter");
  assert.equal((await event).text(), "Enter composing true true");
  const res = await response,
    after = await read();
  console.log(
    before.revision,
    after.revision,
    res?.status(),
    after.work.ledger?.map((r) => [r.task, r.days]),
  );
  assert.equal(after.revision, before.revision, "输入法选词的回车不能提交记录");
});
