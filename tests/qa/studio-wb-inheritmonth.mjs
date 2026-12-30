import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { splitNode } from "../../src/domain/tree.ts";
import { makeLeaf } from "../../src/domain/treeActions.ts";
import { schedule } from "../../src/domain/plan.ts";
const [fri, sat, sun, mon, tue, wed] = [
  "2027-01-29",
  "2027-01-30",
  "2027-01-31",
  "2027-02-01",
  "2027-02-02",
  "2027-02-03",
];
for (const linked of [false, true])
  for (const merge of [false, true])
    await studio(
      (p, data) => {
        Object.assign(p.rootTasks[0], { owner: "p2", days: 1.1 });
        if (linked) p.rootTasks[0].predecessors = [{ id: "ext", lag: 0 }];
        data.projects.push({
          ...p,
          id: "q",
          name: "外项",
          studio: {
            order: ["ext"],
            fixed: [{ id: "ext", from: fri, to: sun, rate: 0.6 }],
            batches: [],
          },
          rootTasks: [
            {
              ...p.rootTasks[1],
              id: "ext",
              owner: "p2",
              start: fri,
              rate: 0.6,
              days: 0.6,
            },
          ],
        });
      },
      async ({ dialog, row, read, save, btn, rebase, page, openStudio }) => {
        await row("a").locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill(fri);
        await btn("确认落位").click();
        const data = (await read()).data;
        splitNode(data.projects[1], "ext", "child");
        data.calendar = { [sat]: true, [sun]: true, [mon]: false };
        await save(data);
        const inherited = (await read()).data;
        assert.equal(inherited.projects[1].studio.fixed[0].id, "child");
        assert.equal(inherited.projects[1].features[0].tasks[0].days, 1.8);
        await rebase();
        await btn("预览更改").click();
        const preview = await dialog.locator(".studioPanelBody").innerText();
        assert.ok(
          preview.includes(linked ? tue : fri) &&
            preview.includes(linked ? wed : sun),
          preview,
        );
        if (merge) {
          await page.keyboard.press("Escape");
          makeLeaf(inherited.projects[1], "ext", 1, inherited.projects);
          inherited.calendar = {};
          await save(inherited);
          const q = (await read()).data.projects[1];
          assert.equal(q.studio.fixed[0].id, "ext");
          assert.equal(q.rootTasks[0].days, 0.6);
          await rebase();
          await btn("预览更改").click();
        }
        const before = await read();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const latest = await read();
        assert.equal(latest.revision, before.revision + 1);
        assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
        const slots = schedule(
          latest.data.projects[0].rootTasks[0],
          latest.data.calendar,
        ).slots.map((s) => [s.day, s.load]);
        console.log({ linked, merge, slots });
        assert.deepEqual(
          slots,
          linked
            ? merge
              ? [
                  [mon, 1],
                  [tue, 0.1],
                ]
              : [
                  [tue, 1],
                  [wed, 0.1],
                ]
            : merge
              ? [
                  [fri, 0.4],
                  [mon, 0.7],
                ]
              : [
                  [fri, 0.4],
                  [sat, 0.4],
                  [sun, 0.3],
                ],
        );
      },
    );
