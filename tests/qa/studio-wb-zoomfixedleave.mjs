import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const native = !!process.env.STUDIO_LEAVE_NATIVE;
const back = !!process.env.STUDIO_LEAVE_BACK;
const pending = !!process.env.STUDIO_LEAVE_PENDING;
for (const dirty of pending ? [true] : [false, true])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
    },
    async ({ row, page, dialog, btn, read, order, openStudio }) => {
      const initial = await read();
      if (back) {
        await btn("退出沉浸排期").click();
        await page.getByText("特性树", { exact: true }).first().click();
        await page.waitForURL((u) => u.searchParams.get("view") === "tree");
        await page.getByText("时间轴", { exact: true }).first().click();
        await page.waitForURL((u) => !u.searchParams.has("view"));
        await openStudio();
      }
      const timeline = page.url();
      if (dirty) await row("c").locator(".studioRank").press("ArrowDown");
      if (pending) {
        await page.route("**/api/plan", (route) =>
          route.request().postDataJSON().op === "save"
            ? route.abort("failed")
            : route.continue(),
        );
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.locator("[data-save-pending=true]").waitFor();
        await page.keyboard.press("Escape");
      }
      const enter = async () => {
        await row("b").locator(".studioName").click();
        await btn("单项操作").click();
        await btn("将本项设为固定投入").click();
      };
      await enter();
      const fields = [
        "固定投入负责人",
        "固定开始日期",
        "固定结束日期",
        "每工作日投入（人日）",
      ].map((k) => dialog.getByLabel(k));
      const expected = ["p2", "2027-01-29", "2027-02-03", "0.237"];
      const values = () => Promise.all(fields.map((f) => f.inputValue()));
      await fields[0].selectOption(expected[0]);
      for (let i = 1; i < 4; i++) await fields[i].fill(expected[i]);
      assert.deepEqual(await values(), expected);
      assert.equal(await dialog.locator("[data-draft]").count(), 1);
      assert.equal(
        await page.evaluate(() =>
          Object.keys(sessionStorage)
            .filter((k) => k.startsWith("sx-studio-"))
            .some((k) => sessionStorage.getItem(k).includes("0.237")),
        ),
        false,
      );
      if (back) {
        await page.goBack();
        const prompt = page.getByRole("alertdialog");
        await btn("继续编辑", prompt).click();
        await page.waitForURL(timeline);
        assert.deepEqual(await values(), expected);
        assert.ok(await btn("应用固定投入").isDisabled());
        await page.goBack();
        await btn("放弃修改", prompt).click();
        await dialog.waitFor({ state: "hidden" });
        await page.waitForURL((u) => u.searchParams.get("view") === "tree");
        await page.goForward();
        await page.waitForURL(timeline);
      } else if (native) {
        for (const leave of [false, true]) {
          const shown = page.waitForEvent("dialog");
          await page.evaluate(() => {
            setTimeout(() => location.reload(), 0);
          });
          const ui = await shown;
          assert.equal(ui.type(), "beforeunload");
          if (!leave) {
            await ui.dismiss();
            assert.deepEqual(await values(), expected);
          } else {
            const navigation = page.waitForEvent("domcontentloaded");
            await ui.accept();
            await navigation;
          }
        }
      } else {
        assert.ok(
          await page.evaluate(
            () =>
              !window.dispatchEvent(
                new Event("beforeunload", { cancelable: true }),
              ),
          ),
        );
        await page.reload();
      }
      await openStudio();
      await row("a").waitFor();
      const restored = dirty && !back;
      assert.deepEqual(await order(), [...(restored ? "abdc" : "abcd")]);
      assert.equal(await btn("撤销").isEnabled(), restored);
      assert.ok(!(await fields[0].isVisible()));
      await enter();
      assert.deepEqual(await values(), [
        "p0",
        "2027-01-04",
        "2027-01-31",
        "0.1",
      ]);
      const latest = await read();
      assert.equal(latest.revision, 2);
      assert.deepEqual(latest.data, initial.data);
      console.log({ native, back, dirty, pending, restored });
    },
  );
