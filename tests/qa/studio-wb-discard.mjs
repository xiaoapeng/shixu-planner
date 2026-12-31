import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

const multi = !!process.env.STUDIO_HISTORY_MULTI;
const pending = !!process.env.STUDIO_HISTORY_PENDING;
await studio(
  (p) => {
    if (multi || pending) {
      p.from = "2027-01-04";
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
    }
  },
  async ({ openStudio, dialog, row, page, btn, order, read }) => {
    const original = await read();
    const initialOrder = await order();
    await btn("退出沉浸排期").click();
    await page.getByText("特性树", { exact: true }).first().click();
    await page.waitForURL((u) => u.searchParams.get("view") === "tree");
    await page.getByText("时间轴", { exact: true }).first().click();
    await page.waitForURL((u) => !u.searchParams.has("view"));
    const timeline = page.url();
    const index = await page.evaluate(() => history.state?.sxIndex);
    const back = () =>
      multi ? page.evaluate(() => history.go(-2)) : page.goBack();
    await openStudio();
    await row("a").locator(".studioRank").press("ArrowDown");
    const edited = ["b", "a", "c", "d"];
    assert.deepEqual(await order(), edited);

    const input = dialog.getByLabel("批次起点");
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
    if (multi || pending) {
      await row("b").locator(".studioName").click();
      await input.fill("2027-02-16");
      await btn("全局").click();
    }
    // Cancelled traversal must preserve both the draft and its undo history.
    await back();
    await btn("继续编辑", page).click();
    await page.waitForURL(timeline);
    if (multi)
      await page.waitForFunction((i) => history.state?.sxIndex === i, index);
    if (multi || pending) {
      assert.equal(await input.inputValue(), "2027-02-16");
      await input.fill("");
    }
    assert.deepEqual(await order(), edited);
    await btn("撤销").click();
    assert.deepEqual(await order(), initialOrder);
    await btn("重做").click();
    assert.deepEqual(await order(), edited);

    await back();
    await btn("放弃修改", page).click();
    await dialog.waitFor({ state: "hidden" });
    if (multi) await page.evaluate(() => history.go(2));
    else {
      await page.waitForURL((u) => u.searchParams.get("view") === "tree");
      await page.goForward();
    }
    if (multi)
      await page.waitForFunction((i) => history.state?.sxIndex === i, index);
    if (multi || pending)
      assert.deepEqual(
        await page.evaluate(() =>
          Object.keys(sessionStorage).filter((k) => k.startsWith("sx-studio-")),
        ),
        [],
      );
    await page.waitForURL(timeline);
    await openStudio();
    await row("a").waitFor();
    if (multi || pending) {
      await row("b").locator(".studioName").click();
      assert.equal(await input.inputValue(), "2027-01-04");
      assert.ok(await btn("撤销").isDisabled());
    }
    const reopened = await order();
    const status = await dialog.locator(".studioStatus").innerText();
    const result = await read();
    console.log({ edited, reopened, status, revision: result.revision });
    assert.equal(result.revision, original.revision);
    assert.deepEqual(result.data, original.data);
    assert.deepEqual(reopened, initialOrder, "放弃修改后不应恢复旧草稿");
    assert.doesNotMatch(status, /已恢复本标签页/);
    assert.equal(await btn("预览更改").isEnabled(), false);
  },
);
