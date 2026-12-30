import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p, data) => {
    const [a, b, c, d] = p.rootTasks;
    Object.assign(a, { days: 1.2 });
    b.days = 0.4;
    Object.assign(c, {
      owner: "p2",
      start: "2027-01-04",
      days: 0.23,
      rate: 0.23,
    });
    d.days = 0.75;
    data.calendar = { "2027-01-06": false, "2027-01-09": true };
    data.people[2].windows = [
      { from: "2027-01-05", to: "2027-01-05", rate: 0.5 },
    ];
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [],
      fixed: [{ id: "c", from: c.start, to: c.start, rate: c.rate }],
    };
  },
  async ({ row, btn, dialog, order, read, openStudio }) => {
    const original = await read();
    await row("a").locator(".studioPick").click();
    await row("d")
      .locator(".studioPick")
      .click({ modifiers: ["Shift"] });
    await btn("分给周宁").click();
    await row("a").locator(".studioName").click();
    const date = dialog.getByLabel("批次起点");
    await date.fill("2027-01-04");
    await btn("确认落位").click();
    await row("d").locator(".studioName").click();
    await date.fill("2027-01-04");
    await btn("确认落位").click();
    const snap = async () => ({
      order: await order(),
      bars: await dialog
        .locator(".studioBar")
        .evaluateAll((els) =>
          els.map((el) => [
            el.title,
            Array.from(el.querySelectorAll("span"), (s) => s.title),
          ]),
        ),
    });
    const frames = [await snap()];
    for (let i = 0; i < 24; i++) {
      const step = i % 6;
      if (step === 0 || step === 3)
        await row("b")
          .locator(".studioRank")
          .press(step === 0 ? "ArrowUp" : "ArrowDown");
      else
        await row(step === 2 || step === 4 ? "d" : "a")
          .locator(".studioBar")
          .press(step < 3 ? "ArrowRight" : "ArrowLeft");
      frames.push(await snap());
      assert.notDeepEqual(frames.at(-1), frames.at(-2));
    }
    for (let i = 23; i >= 0; i--) {
      await btn("撤销").click();
      assert.deepEqual(await snap(), frames[i]);
    }
    for (let i = 1; i <= 24; i++) {
      await btn("重做").click();
      assert.deepEqual(await snap(), frames[i]);
    }
    await btn("退出沉浸排期").click();
    await btn("保留并退出").click();
    await openStudio();
    await row("a").waitFor();
    assert.deepEqual(await snap(), frames.at(-1));
    assert.equal((await read()).revision, original.revision);
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    const saved = await read();
    assert.equal(saved.revision, original.revision + 1);
    assert.deepEqual(saved.data.projects[0].studio.batches, [
      ["a", "b"],
      ["d"],
    ]);
    assert.deepEqual(
      saved.data.projects[0].studio.fixed,
      original.data.projects[0].studio.fixed,
    );
    await openStudio();
    await row("a").waitFor();
    assert.deepEqual(await snap(), frames.at(-1));
    console.log("24 步调序平移的逐日投入，撤销、重做、暂存、提交和重开一致");
  },
);
