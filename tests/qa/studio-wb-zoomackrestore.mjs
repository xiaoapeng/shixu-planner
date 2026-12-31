import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const mode = process.env.STUDIO_MIDDLE_MODE ?? "clear";
assert.ok(
  ["clear", "release", "assign", "shift", "calendar", "remove"].includes(mode),
);
const history = !process.env.STUDIO_NO_HISTORY;

const tailMove = mode === "remove" && process.env.STUDIO_MIDDLE_TAIL === "1";
const transfer =
  mode === "remove" && process.env.STUDIO_MIDDLE_TRANSFER === "1";
const fri = "2027-01-29";
for (const checkMiddle of [false, true])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.studio = {
        order: [..."abcd"],
        batches: [["a"], ["b"], ["c"], ["d"]],
        fixed: [],
      };
      const [a, b, c, d] = p.rootTasks;
      for (const id of ["e", "f"]) {
        p.rootTasks.push({ ...d, id, name: "任务" + id });
        p.studio.order.push(id);
      }
      a.days = 4;
      a.owner = d.owner = "p2";

      Object.assign(b, { owner: "p0", start: "2027-01-11", days: 4 });
      Object.assign(c, { owner: "p0", start: p.from });
      data.calendar[fri] = false;
    },
    async ({ row, dialog, btn, read, page, rebase, save, openStudio }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await btn("全局").click();
      await choose("a");
      await input.fill(fri);
      await btn("确认落位").click();
      await choose("a");
      await input.fill("2027-01-28");
      await btn("整体平移").click();
      let pending;
      {
        await page.route("**/api/plan", async (route) => {
          const data = route.request().postDataJSON();
          if (data.op === "save" && !pending) {
            pending = { url: route.request().url(), data };
            return route.abort("failed");
          }
          return route.continue();
        });
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.locator(".studioPanelBody .studioWarn").waitFor();
        await page.keyboard.press("Escape");
      }
      await row("e").locator(".studioRank").press("ArrowDown");
      await choose("d");
      const first = await input.inputValue();
      {
        const response = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(response.status(), 200);
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
        const data = (await read()).data;
        const cleared = structuredClone(data);
        const a = cleared.projects[0].rootTasks[0];
        if (mode === "calendar") cleared.calendar["2027-02-01"] = false;
        else if (mode === "shift") a.start = "2027-03-01";
        else if (mode === "assign") a.owner = "p0";
        else a.start = "";
        if (mode === "release" || mode === "remove") {
          a.owner = "";
          cleared.projects[0].studio.batches =
            cleared.projects[0].studio.batches.filter((g) => !g.includes("a"));
        }
        if (mode === "remove") {
          const p = cleared.projects[0];
          p.rootTasks = p.rootTasks.filter((t) => t.id !== "a");
          p.studio.order = p.studio.order.filter((id) => id !== "a");
          if (transfer)
            cleared.projects.push({
              ...p,
              id: "outside",
              name: "外部",
              studio: undefined,
              rootTasks: [{ ...a, owner: "p0", start: "2027-03-15" }],
            });
        }
        await save(cleared);
        if (checkMiddle || tailMove) {
          await rebase();
          await choose("d");
          console.log({ middle: await input.inputValue() });
          if (transfer) assert.equal(await input.inputValue(), "2027-01-05");
          const restore = process.env.STUDIO_MIDDLE_RESTORE;
          if (tailMove) {
            await choose("b");
            await input.fill("2027-03-01");
            await btn("整体平移").click();
            await choose("d");
            console.log({ beforeReload: await input.inputValue() });
          }
          if (restore && checkMiddle) {
            await btn("退出沉浸排期").click();
            await btn("保留并退出").click();
            await dialog.waitFor({ state: "hidden" });
            if (restore === "reload") await page.reload();
            await openStudio();
            await row("d").waitFor();
            await choose("d");
            if (transfer)
              assert.equal(
                await input.inputValue(),
                tailMove ? "2027-03-01" : "2027-01-05",
              );
          }
        }
        if (tailMove) {
          const next = (await read()).data;
          next.projects[0].name += "改名";
          await save(next);
        } else await save(data);
        await rebase();
        if (history) {
          await btn("撤销").click();
          await choose("d");
          console.log({ undone: await input.inputValue() });
          await btn("重做").click();
        }
      }
      await choose("d");
      const suggestion = await input.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.data.calendar[fri], false);
      const saved = latest.data.projects[0].rootTasks
        .slice(0, tailMove ? 3 : 4)
        .map((t) => t.start);
      assert.equal(latest.revision, 6);
      if (transfer && tailMove)
        assert.equal(latest.data.projects[1].rootTasks[0].start, "2027-03-15");
      assert.deepEqual(latest.data.projects[0].studio.order, [
        ...(tailMove ? "bcdfe" : "abcdfe"),
      ]);
      console.log({ mode, history, checkMiddle, first, suggestion, saved });
      results.push([suggestion, ...saved]);
    },
  );
assert.deepEqual(
  results[0],
  tailMove
    ? ["2027-03-01", "2027-03-01", "2027-01-04", "2027-03-01"]
    : ["2027-02-01", "2027-01-28", "2027-01-11", "2027-01-04", "2027-02-04"],
);
assert.deepEqual(results[1], results[0]);
