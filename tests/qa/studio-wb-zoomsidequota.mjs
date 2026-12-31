import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
for (const exit of ["save", "drop", "keep"])
  await studio(
    (p) => {
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
    },
    async ({ row, page, read, btn, dialog, openStudio, order }) => {
      const field = dialog.getByLabel("批次起点");
      const choose = () => row("b").locator(".studioName").click();
      const sizes = () =>
        page.evaluate(() =>
          Object.keys(sessionStorage)
            .filter((k) => k.startsWith("sx-studio-"))
            .map((k) => ({
              separate: k.endsWith(":hints"),
              size: sessionStorage.getItem(k).length,
            }))
            .sort((a, b) => Number(a.separate) - Number(b.separate)),
        );
      await row("c").locator(".studioRank").press("ArrowDown");
      const original = await sizes();
      assert.equal(original.length, 1);
      await choose();
      await field.fill("");
      const blank = await sizes();
      assert.equal(blank.length, 2);
      assert.deepEqual(blank[0], original[0]);
      await page.evaluate(() => {
        let n = 0;
        for (let i = 2 ** 22; i > 0; i = Math.floor(i / 2))
          try {
            sessionStorage.setItem("wb-space", "x".repeat(n + i));
            n += i;
          } catch (e) {
            if (e.name !== "QuotaExceededError") throw e;
          }
      });
      await field.fill("2027-02-16");
      const combined = await sizes();
      assert.equal(combined.length, 1);
      assert.ok(combined[0].size > original[0].size);
      await page.evaluate(() => sessionStorage.removeItem("wb-space"));
      await field.fill("2027-02-17");
      const latest = await sizes();
      assert.equal(latest.length, 2);
      assert.deepEqual(latest[0], combined[0]);
      console.log({ exit, original, blank, combined, latest });
      await btn("退出沉浸排期").click();
      await btn(exit === "drop" ? "放弃草稿" : "保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
      if (exit === "drop") assert.deepEqual(await sizes(), []);
      await page.reload();
      await openStudio();
      await choose();
      assert.equal(
        await field.inputValue(),
        exit === "drop" ? "2027-01-01" : "2027-02-17",
      );
      assert.deepEqual(await order(), [...(exit === "drop" ? "abcd" : "abdc")]);
      if (exit === "save") {
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        assert.deepEqual(await sizes(), []);
        const { revision, data } = await read();
        assert.equal(revision, 3);
        assert.equal(data.projects[0].rootTasks[1].start, "2027-02-17");
      } else assert.equal((await read()).revision, 2);
    },
  );
