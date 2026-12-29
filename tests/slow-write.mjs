import assert from "node:assert/strict";

export async function checkSlowWrite(p, op, field, submit, otherAction) {
  const input = p.getByLabel(field);
  const text = await input.inputValue();
  const dialog = p.locator("dialog[open]");
  const button = dialog.getByRole("button", { name: submit, exact: true });
  const started = Promise.withResolvers(),
    release = Promise.withResolvers();
  const intercept = async (route) => {
    if (route.request().postDataJSON()?.op !== op) return route.continue();
    started.resolve();
    await release.promise;
    await route.fulfill({ status: 400, json: { error: "模拟拒绝本次保存" } });
  };
  await p.route("**/api/plan", intercept);
  try {
    await button.click();
    await started.promise;
    assert.ok(await input.isDisabled(), field + "在请求完成前必须锁定");
    assert.ok(await button.isDisabled());
    if (otherAction)
      assert.ok(
        await dialog
          .getByRole("button", { name: otherAction, exact: true })
          .isDisabled(),
      );
    assert.ok(await p.locator("dialog[open] header button").isDisabled());
    await p.keyboard.press("Escape");
    assert.ok(await input.isVisible());
  } finally {
    release.resolve();
  }
  await p.locator("dialog .saveFailure").waitFor();
  await p.unroute("**/api/plan", intercept);
  assert.ok(await input.isEditable());
  assert.equal(await input.inputValue(), text);
  assert.ok(await button.isEnabled());
}
