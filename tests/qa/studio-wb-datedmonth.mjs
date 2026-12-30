import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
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
          await pick.getByText(/无法分配|保留原排期/).waitFor();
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
          assert.equal(await pick.isDisabled(), shortage);
          if (shortage) {
            assert.ok(label.includes(first));
            assert.equal((await read()).revision, 2);
            return;
          }
          await pick.click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          const p = (await read()).data.projects[0];
          const tasks =
            p.features[0]?.tasks ||
            p.rootTasks.filter((t) => ["a", "c"].includes(t.id));
          assert.deepEqual(
            tasks.map((t) => [t.owner, t.start]),
            [
              ["p2", tue],
              ["p2", sat],
            ],
          );
        },
      );
    }
assert.deepEqual(failed, []);
