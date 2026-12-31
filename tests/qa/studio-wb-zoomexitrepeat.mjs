import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const action of ["exit", "save", "keep"])
  await studio(
    () => {},
    async ({ page, row, btn, dialog, read }) => {
      if (action !== "exit")
        await row("c").locator(".studioRank").press("ArrowDown");
      if (action === "save") await btn("预览更改").click();
      if (action === "keep") await btn("退出沉浸排期").click();
      const button = btn(
        action === "exit"
          ? "退出沉浸排期"
          : action === "save"
            ? "确认保存"
            : "保留并退出",
      );
      await button.focus();
      await page.keyboard.down("Enter");
      await dialog.waitFor({ state: "hidden" });
      const frame = () =>
        page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      await frame();
      const focus = () =>
        page.evaluate(
          () =>
            document.activeElement.ariaLabel || document.activeElement.tagName,
        );
      const before = await focus();
      if (!process.env.STUDIO_EXIT_SHORT) await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await frame();
      const after = await focus();
      const open = await dialog.isVisible();
      const tools = await page
        .getByRole("dialog", { name: "排期工具" })
        .isVisible();
      const { revision } = await read();
      console.log(
        JSON.stringify({ action, before, after, open, tools, revision }),
      );
      assert.equal(revision, action === "save" ? 3 : 2);
      if (open || tools) failed.push(action);
    },
  );
assert.deepEqual(failed, []);
