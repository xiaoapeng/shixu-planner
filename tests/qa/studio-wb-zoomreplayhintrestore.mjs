import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";

const results = [];
const fri = "2027-01-29";
for (const mode of ["direct", "reopen", "reload"])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.studio = {
        order: [..."abcdef"],
        batches: [["a"], ["b"], ["c"], ["d"]],
        fixed: [],
      };
      const [a, b, c, d] = p.rootTasks;
      for (const id of ["e", "f"])
        p.rootTasks.push({ ...d, id, name: "任务" + id });
      a.owner = d.owner = "p2";
      Object.assign(b, { owner: "p0", start: "2027-01-11" });
      Object.assign(c, { owner: "p0", start: p.from });
    },
    async ({ row, dialog, btn, read, page, rebase, save, openStudio }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await choose("a");
      await input.fill(fri);
      await btn("确认落位").click();
      let pending;
      const ack = process.env.STUDIO_ACK === "ack";
      if (ack) {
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
      if (mode !== "direct") {
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        await dialog.waitFor({ state: "hidden" });
        if (mode === "reload") await page.reload();
        await openStudio();
        await row("a").waitFor();
      }
      await row("e").locator(".studioRank").press("ArrowDown");
      await choose("d");
      const before = await input.inputValue();
      if (ack) {
        const response = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(response.status(), 200);
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await dialog.getByText(/上次提交已保存，请核对后续修改/).waitFor();
      }
      const remote = (await read()).data;
      remote.calendar[fri] = false;
      await save(remote);
      await rebase();
      assert.match(await dialog.locator(".studioSummary").innerText(), /任务d/);
      const suggestion = await input.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const p = latest.data.projects[0];
      assert.equal(latest.revision, ack ? 5 : 4);
      assert.deepEqual(p.studio.order, [..."abcdfe"]);
      const [a, , , d] = p.rootTasks;
      const actualA = schedule(a, latest.data.calendar).start;
      const actualD = schedule(d, latest.data.calendar).start;
      console.log(
        JSON.stringify({ mode, before, suggestion, actualA, actualD }),
      );
      results.push([before, suggestion, actualA, actualD]);
    },
  );
for (const result of results)
  assert.deepEqual(result, [
    "2027-01-05",
    "2027-02-01",
    "2027-02-01",
    "2027-02-02",
  ]);
