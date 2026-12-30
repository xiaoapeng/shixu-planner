import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

await studio(
  () => {},
  async ({ openStudio, dialog, row, page, btn, order, read }) => {
    const original = await read();
    const initialOrder = await order();
    await btn("退出沉浸排期").click();
    await page.getByText("特性树", { exact: true }).first().click();
    await page.waitForURL((u) => u.searchParams.get("view") === "tree");
    await page.getByText("时间轴", { exact: true }).first().click();
    await page.waitForURL((u) => !u.searchParams.has("view"));
    const timeline = page.url();
    await openStudio();
    await row("a").locator(".studioRank").press("ArrowDown");
    const edited = ["b", "a", "c", "d"];
    assert.deepEqual(await order(), edited);

    // Cancelled traversal must preserve both the draft and its undo history.
    await page.goBack();
    await btn("继续编辑", page).click();
    await page.waitForURL(timeline);
    assert.deepEqual(await order(), edited);
    await btn("撤销").click();
    assert.deepEqual(await order(), initialOrder);
    await btn("重做").click();
    assert.deepEqual(await order(), edited);

    await page.goBack();
    await btn("放弃修改", page).click();
    await dialog.waitFor({ state: "hidden" });
    await page.waitForURL((u) => u.searchParams.get("view") === "tree");
    await page.goForward();
    await page.waitForURL(timeline);
    await openStudio();
    await row("a").waitFor();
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
