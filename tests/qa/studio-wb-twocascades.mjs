import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const cases = [];
for (const reload of [false, true])
  for (const linked of [false, true])
    await studio(
      (p, data) => {
        const [a, b] = p.rootTasks;
        a.owner = "p2";
        a.start = "2027-01-04";
        b.owner = "p0";
        b.start = "2027-01-05";
        b.predecessors = [{ id: "a", lag: 0 }];
        data.projects.push({
          ...p,
          id: "q",
          name: "外项",
          rootTasks: [{ ...b, id: "external", name: "外部复核" }],
        });
        p.rootTasks[1] = { ...p.rootTasks[2], id: "b", name: "普通任务" };
        p.studio = { order: [..."abcd"], fixed: [], batches: [["a"]] };
      },
      async ({ row, btn, dialog, page, openStudio, read, order }) => {
        const requests = [];
        await page.route("**/api/plan", (route) => {
          const req = route.request();
          if (req.postDataJSON().op === "save" && requests.length < 2) {
            requests.push({ url: req.url(), data: req.postDataJSON() });
            return route.abort("failed");
          }
          return route.continue();
        });
        for (const key of ["ArrowRight", "ArrowLeft"])
          await row("a").locator(".studioBar").press(key);
        await row("a").locator(".studioBar").press("ArrowRight");
        for (const cascade of [true, false]) {
          await btn("预览更改").click();
          await btn("确认保存").click();
          if (cascade) await btn("保存并顺延 1 项", page).click();
          else {
            await page
              .locator(".impact")
              .getByText("仅保存原修改", { exact: true })
              .click();
            await btn("保留风险并保存", page).click();
          }
          await dialog.locator(".studioPanelBody .studioWarn").waitFor();
          await page.keyboard.press("Escape");
        }
        assert.equal(requests.length, 2);
        const pending = requests[linked ? 0 : 1];
        await btn("撤销").click();
        await row("c").locator(".studioRank").press("ArrowDown");
        await btn("退出沉浸排期").click();
        await btn("保留并退出").click();
        if (reload) await page.reload();
        await openStudio();
        await row("a").waitFor();
        assert.deepEqual(await order(), ["a", "b", "d", "c"]);
        const response = await page.request.post(pending.url, {
          headers: { origin: new URL(pending.url).origin, "x-shixu": "1" },
          data: pending.data,
        });
        assert.equal(response.status(), 200);
        const saved = (await read()).data.projects;
        assert.deepEqual(
          saved.map((p) => p.rootTasks[0].start),
          ["2027-01-05", linked ? "2027-01-06" : "2027-01-05"],
        );
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await btn("核对新版本").click();
        const first = await dialog.locator(".studioPanelBody").innerText();
        await btn("重算并核对").click();
        const text = await dialog.locator(".studioPanelBody").innerText();
        console.log({
          reload,
          linked,
          text: text.split("\n").filter(Boolean).slice(0, 4),
        });
        cases.push({ reload, linked, first, text });
        await btn("保留已保存的操作并重算").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const latest = await read();
        assert.equal(latest.revision, 4);
        assert.deepEqual(latest.data.projects[1], saved[1]);
        assert.deepEqual(latest.data.projects[0].rootTasks, saved[0].rootTasks);
        assert.deepEqual(await order(), ["a", "b", "d", "c"]);
      },
    );
for (const item of cases) {
  assert.match(item.text, /已写入计划/);
  assert.match(item.text, /任务a/);
  assert.match(item.text, /第 3 步/);
  if (item.linked) assert.match(item.text, /外部复核|联动顺延 1 项/);
  else assert.doesNotMatch(item.text, /外部复核|联动顺延 1 项/);
}
