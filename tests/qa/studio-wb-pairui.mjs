import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const grouped of [true, false])
  await studio(
    (p) => {
      p.rootTasks.push({ ...p.rootTasks[3], id: "e", name: "任务e" });
      p.rootTasks.forEach((t) => (t.owner = "p2"));
      p.studio = {
        order: [..."abcde"],
        batches: grouped ? [[..."ab"], [..."cd"]] : [],
        fixed: [],
      };
    },
    async ({ btn, row, order, read, save, dialog, page, rebase }) => {
      if (grouped) {
        const [a, c] = await Promise.all(
          ["a", "c"].map((id) => row(id).locator(".studioRank").boundingBox()),
        );
        await page.mouse.move(a.x + 10, a.y + 10);
        await page.mouse.down();
        await page.mouse.move(c.x + 10, c.y + 10, { steps: 9 });
        await page.mouse.up();
      } else {
        await btn("连依赖").click();
        for (const id of ["c", "a"])
          await row(id).locator(".studioName").click();
        await btn("调序并连线").click();
        if (await btn("取消连线").isVisible()) await btn("取消连线").click();
        await btn("依赖 1").click();
        await btn("解除依赖").click();
      }
      assert.equal((await order()).join(""), grouped ? "cdabe" : "bcade");
      const latest = await read();
      latest.data.projects[0].studio.order = [...(grouped ? "abecd" : "cabde")];
      await save(latest.data);
      await rebase();
      const text = await dialog.innerText();
      const message = text
        .split("\n")
        .filter((x) => /冲突|未完成|重算|一致/.test(x));
      const current = (await order()).join("");
      console.log({ grouped, current, message });
      if (
        grouped
          ? !text.includes("第 1 步未完成")
          : current === "cabde" && !text.includes("冲突")
      )
        failures.push({ grouped, current });
    },
  );
assert.deepEqual(failures, []);
