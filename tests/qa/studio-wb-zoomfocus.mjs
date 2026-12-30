import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { zoomProject, wed } from "./studio-zoom-fixture.mjs";
const lost = [];
await studio(zoomProject, async ({ row, page, dialog, btn, read }) => {
  await row("a").locator(".studioName").click();
  const start = dialog.getByLabel("批次起点"),
    initial = await start.inputValue();
  for (const type of ["zoom", "balance", "bar"]) {
    await btn("全局").click();
    const el =
      type === "bar"
        ? row("a").locator(".studioBar")
        : type === "zoom"
          ? dialog.locator("[data-studio-zoom]").last()
          : dialog.locator('[data-studio-balance="' + wed + '"]');
    const expected =
      type === "bar" ? null : await el.getAttribute("data-studio-" + type);
    await el.press("Enter");
    await dialog.locator("[data-studio-day]").first().waitFor();
    const active = () =>
      dialog.evaluate((root) => {
        const a = document.activeElement;
        return {
          inside: root.contains(a),
          tag: a.tagName,
          name: a.className,
          label:
            a.ariaLabel ||
            a.title ||
            (a.tagName === "BUTTON" ? a.textContent.slice(0, 12) : ""),
          day: a.dataset.studioDay,
        };
      });
    const focus = await active();
    await page.keyboard.press(
      process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab",
    );
    const next = await active();
    console.log({ type, focus, next });
    if (!focus.inside) lost.push(type);
    if (expected) assert.equal(focus.day, expected);
    else assert.match(focus.name, /studioBar/);
    assert.equal(await start.inputValue(), initial);
    assert.ok(await btn("预览更改").isDisabled());
  }
  assert.equal((await read()).revision, 2);
  assert.deepEqual(lost, []);
});
