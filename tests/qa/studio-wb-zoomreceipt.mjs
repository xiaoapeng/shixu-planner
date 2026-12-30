import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const fri = "2027-01-29";
for (const late of [false, true])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.studio = {
        order: [..."abcd"],
        batches: [["a"], ["b"], ["c"], ["d"]],
        fixed: [],
      };
      const [a, b, c, d] = p.rootTasks;
      a.owner = d.owner = "p2";

      Object.assign(b, { owner: "p0", start: "2027-01-11", days: 4 });
      Object.assign(c, { owner: "p0", start: p.from });
      data.calendar[fri] = false;
    },
    async ({ row, dialog, btn, read, page, rebase }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await btn("全局").click();
      await choose("a");
      await input.fill(fri);
      await btn("确认落位").click();
      let pending;
      if (late) {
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
      await choose("b");
      await input.fill("2027-01-28");
      await btn("整体平移").click();
      await choose("d");
      const first = await input.inputValue();
      if (late) {
        const response = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(response.status(), 200);
        await rebase();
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
        .slice(0, 4)
        .map((t) => t.start);
      console.log({ late, first, suggestion, saved });
      results.push([first, suggestion, ...saved]);
    },
  );
assert.deepEqual(results[0], [
  "2027-02-01",
  "2027-02-01",
  "2027-02-01",
  "2027-01-28",
  "2027-01-04",
  "2027-02-02",
]);
assert.deepEqual(results[1], results[0]);
