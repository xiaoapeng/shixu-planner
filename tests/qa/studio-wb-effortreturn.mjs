import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";

const guards = {
  temporary: { owner: "p0" },
  independent: { owner: "p7" },
  scheduled: { start: "2027-02-01" },
  load: { days: 1.5 },
  curve: { profile: [0.25, 0.75, 1] },
};
const guard = process.env.STUDIO_RETURN_GUARD;
if (guard) assert.ok(Object.hasOwn(guards, guard));
await studio(
  (p) => {
    p.rootTasks[1].owner = "p2";
    p.studio = { order: [..."abcd"], batches: [], fixed: [] };
  },
  async ({ row, btn, dialog, save, read, rebase, order }) => {
    const owner = row("b").locator(".studioOwner");
    await owner.click();
    await btn("分给林晓").click();
    await row("b").locator(".studioName").click();
    await btn("单项操作").click();
    await btn("改工作量").click();
    await dialog.getByRole("spinbutton", { name: /工作量（人日）/ }).fill("2");
    await btn("应用").click();
    await owner.click();
    await btn("分给周宁").click();
    await row("c").locator(".studioRank").press("ArrowDown");
    const { data } = await read();
    data.projects[0].rootTasks[1].days = 2;
    if (guard) Object.assign(data.projects[0].rootTasks[1], guards[guard]);
    await save(data);
    await rebase();
    if (guard) {
      const alert = await dialog
        .locator(".studioPanel.rebase [role=alert]")
        .innerText();
      console.log({ guard, alert });
      assert.match(alert, /第 2 步未完成.*(工作量|人选|排期)/);
      const latest = await read();
      assert.equal(latest.revision, 3);
      assert.deepEqual(latest.data, data);
      return;
    }
    assert.deepEqual(
      await dialog.locator(".studioPanel.rebase [role=alert]").allInnerTexts(),
      [],
    );
    await btn("撤销").click();
    assert.deepEqual(await order(), [..."abcd"]);
    assert.equal(await owner.getAttribute("title"), "周宁");
    assert.ok(await btn("预览更改").isDisabled());
    if (await btn("撤销").isEnabled()) {
      await btn("撤销").click();
      console.log({
        owner: await owner.getAttribute("title"),
        preview: await btn("预览更改").isEnabled(),
      });
      assert.deepEqual((await read()).data, data);
      assert.fail("撤销调序后仍可撤销已抵消的改派");
    }
    await btn("重做").click();
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const latest = await read();
    assert.equal(latest.revision, 4);
    assert.deepEqual(
      latest.data.projects[0].rootTasks,
      data.projects[0].rootTasks,
    );
    assert.deepEqual(latest.data.projects[0].studio.order, [..."abdc"]);
  },
);
