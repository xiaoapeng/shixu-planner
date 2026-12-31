import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const failed = [];
const remote = process.env.STUDIO_SPLIT_REMOTE === "1";
const typed = process.env.STUDIO_SPLIT_EMPTY
  ? ""
  : remote
    ? "2027-01-29"
    : "2027-02-16";
for (const mode of ["direct", "reopen", "reload"])
  for (const offset of [false, true])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
        p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
        if (remote)
          data.projects.push({
            ...p,
            id: "q",
            name: "外部",
            studio: undefined,
            rootTasks: [
              {
                ...p.rootTasks[3],
                id: "x",
                owner: "p2",
                start: "2027-01-29",
                profile: [0.2, 0.3, 0.1],
                days: 0.6,
              },
            ],
          });
      },
      async ({ page, row, btn, dialog, openStudio, read, save, rebase }) => {
        const choose = (id) => row(id).locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        await choose("b");
        await field.fill(typed);
        if (offset) {
          const rank = row("c").locator(".studioRank");
          await rank.press("ArrowDown");
          await rank.press("ArrowUp");
          assert.ok(await btn("预览更改").isDisabled());
        }
        await choose("b");
        assert.equal(await field.inputValue(), typed);
        await btn("管理批次").click();
        await btn("解散").click();
        if (mode !== "direct") {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await dialog.waitFor({ state: "hidden" });
          if (mode === "reload") await page.reload();
          await openStudio();
        }
        let other;
        if (remote) {
          const data = (await read()).data;
          data.calendar["2027-01-30"] = true;
          data.calendar["2027-02-01"] = false;
          other = data.projects[1];
          other.rootTasks[0].profile = [0.15, 0.4, 0.05];
          await save(data);
          await rebase();
        }
        await btn("撤销").click();
        await choose("a");
        const after = await field.inputValue();
        const enabled = await btn("确认落位").isEnabled();
        let saved = [];
        if (enabled) {
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          const latest = await read();
          assert.equal(latest.revision, remote ? 4 : 3);
          if (remote) {
            assert.deepEqual(latest.data.projects[1], other);
            const slots = latest.data.projects[0].rootTasks
              .slice(0, 2)
              .map((t) =>
                schedule(t, latest.data.calendar).slots.map((s) => [
                  s.day,
                  s.load,
                ]),
              );
            assert.deepEqual(slots, [
              [
                ["2027-01-29", 0.85],
                ["2027-01-30", 0.15],
              ],
              [
                ["2027-01-30", 0.45],
                ["2027-02-02", 0.55],
              ],
            ]);
          }
          assert.deepEqual(latest.data.projects[0].studio.batches, [
            ["a", "b"],
          ]);
          saved = latest.data.projects[0].rootTasks
            .slice(0, 2)
            .map((t) => t.start);
        }
        if (!typed) assert.equal((await read()).revision, remote ? 3 : 2);
        const result = { mode, offset, typed, after, enabled, saved };
        console.log(JSON.stringify(result));
        if (
          after !== typed ||
          enabled !== !!typed ||
          (typed && saved[0] !== typed)
        )
          failed.push(result);
      },
    );
assert.deepEqual(failed, []);
