import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
import { analyze } from "../../src/domain/plan.ts";
const sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02",
  failed = [];
for (const option of ["feature", "batch", "gap"])
  for (const extra of [false, true])
    for (const shortage of [false, true]) {
      const first = extra ? sat : mon;
      await studio(
        (p, data) => {
          p.from = "2027-01-04";
          data.calendar = { [sat]: extra };
          const [a, b, c, d] = p.rootTasks;
          for (const t of [a, c])
            Object.assign(t, {
              start: t === a ? tue : sat,
              days: 0.2,
              rate: 0.2,
              owner: option === "feature" ? "" : "p0",
            });
          if (option === "batch") {
            p.studio = { order: [..."acbd"], batches: [["a", "c"]], fixed: [] };
          }
          if (option === "feature") {
            p.features = [
              { id: "phaseA", name: "开发", color: 0, tasks: [a, c] },
            ];
            p.rootTasks = [b, d];
          }
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            features: [],
            studio: undefined,
            rootTasks: [
              {
                ...d,
                id: "ext",
                owner: "p2",
                start: sat,
                days: shortage ? 0.81 : 0.8,
                rate: 1,
              },
            ],
          });
        },
        async ({ row, btn, read, dialog, page, openStudio }) => {
          const before = await read();
          if (option === "feature") {
            await btn("选特性").click();
            await dialog.locator(".studioFeature input").first().check();
            await btn("选择未指派项").click();
          } else if (option === "batch")
            await row("a").locator(".studioOwner").click();
          else {
            await row("a").locator(".studioPick").click();
            await row("c")
              .locator(".studioPick")
              .click({ modifiers: ["Meta"] });
          }
          const pick = btn("分给周宁");
          await pick
            .getByText(shortage ? "按余量改派" : "保留原排期")
            .waitFor();
          const header = (await dialog.locator(".studioPanelBody").innerText())
            .split("\n")
            .filter((l) => l.includes("余量"));
          const label = await pick.innerText();
          console.log({ option, extra, shortage, header, label });
          if (
            !header.join().includes(first) ||
            !label.includes(shortage ? "余 0.19 人日" : "余 0.2 人日")
          )
            failed.push({ option, extra, shortage });
          assert.ok(await pick.isEnabled());
          if (shortage) assert.match(label, /2\/2 完成/);
          await pick.click();
          await btn("预览更改").click();
          assert.equal((await read()).revision, 2);
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const latest = await read();
          assert.equal(latest.revision, before.revision + 1);
          assert.deepEqual(latest.data.projects[1], before.data.projects[1]);
          const p = latest.data.projects[0];
          const tasks =
            p.features[0]?.tasks ||
            p.rootTasks.filter((t) => ["a", "c"].includes(t.id));
          assert.deepEqual(
            tasks.map((t) => [t.owner, t.start]),
            [
              ["p2", tue],
              ["p2", shortage ? first : sat],
            ],
          );
          const model = analyze(latest.data);
          assert.deepEqual(model.conflicts, []);
          assert.deepEqual(model.items.get("a").slots, [
            { day: tue, load: 0.2 },
          ]);
          assert.deepEqual(
            model.items.get("c").slots,
            shortage
              ? [
                  { day: first, load: 0.19 },
                  { day: extra ? mon : tue, load: 0.01 },
                ]
              : [{ day: first, load: 0.2 }],
          );
        },
      );
    }
assert.deepEqual(failed, []);
