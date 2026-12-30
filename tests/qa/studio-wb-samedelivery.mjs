import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const change of ["none", "keys", "load"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      Object.assign(p.rootTasks[0], {
        days: 1.46,
        delivery: {
          testDays: 3,
          unit: "work",
          strategy: "custom",
          repair: 0.46,
          profile: [0.17, 0, 0.29],
        },
      });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[1],
            id: "ext",
            owner: "p2",
            start: p.from,
            days: 0.4,
            rate: 0.4,
          },
        ],
      });
    },
    async ({ btn, row, dialog, read, save, rebase, order }) => {
      await row("a").locator(".studioPick").click();
      await btn("分给周宁").click();
      await row("c").locator(".studioRank").press("ArrowDown");
      const data = (await read()).data,
        p = data.projects[0],
        a = p.rootTasks[0];
      a.owner = "p2";
      p.studio = { order: [..."abcd"], fixed: [], batches: [["a"]] };
      const old = structuredClone(a.delivery);
      if (change === "keys")
        a.delivery = Object.fromEntries(Object.entries(old).reverse());
      if (change === "load") a.delivery.profile = [0.16, 0, 0.3];
      await save(data);
      const remote = await read();
      const value = remote.data.projects[0].rootTasks[0].delivery;
      if (change !== "load") assert.deepEqual(value, old);
      await rebase();
      const enabled = await btn("预览更改").isEnabled();
      console.log({
        change,
        keys: Object.keys(value),
        enabled,
        message: (await dialog.innerText()).slice(-108),
      });
      if (enabled !== (change !== "load")) failed.push(change);
      if (enabled) {
        assert.deepEqual(await order(), [..."abdc"]);
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const after = await read();
        assert.deepEqual(after.data.projects[0].rootTasks[0].delivery, value);
        assert.deepEqual(after.data.projects[1], remote.data.projects[1]);
      }
    },
  );
assert.deepEqual(failed, []);
