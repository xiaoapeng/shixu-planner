import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const start = "2027-12-31";
const active = Number(process.env.STUDIO_ACTIVE_PROJECT || 1);
const winner = Number(process.env.STUDIO_FIRST_SAVE || 0);
await studio(
  (p, d) => {
    p.name = "同名项目";
    p.from = start;
    p.to = "2028-01-31";
    d.calendar["2028-01-01"] = false;
    d.calendar["2028-01-02"] = true;
    p.rootTasks = [
      { ...p.rootTasks[0], name: "联调", owner: "p2", days: 0.68 },
    ];
    d.projects.push(
      { ...p, id: "other", rootTasks: [{ ...p.rootTasks[0], id: "q" }] },
      {
        ...p,
        id: "outside",
        name: "支援",
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            start,
            days: 1,
            profile: [0.35, 0.65],
          },
        ],
      },
    );
  },
  async ({ page, row, openStudio, btn, dialog, read, rebase }) => {
    page.setDefaultTimeout(8000);
    const initial = await read(),
      requests = [];
    const url = new URL(page.url());
    async function switchTo(i) {
      url.searchParams.set("project", initial.data.projects[i].id);
      await page.goto(url.href);
      await openStudio();
      await row(i ? "q" : "a").waitFor();
    }
    await page.route("**/api/plan", (route) => {
      const req = route.request(),
        data = req.postDataJSON();
      if (data.op === "save" && requests.length < 2) {
        requests.push({ url: req.url(), data });
        return route.abort("failed");
      }
      return route.continue();
    });
    for (let i = 0; i < 2; i++) {
      if (i) await switchTo(i);
      const item = row(i ? "q" : "a");
      await item.locator(".studioName").click();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.locator("[data-save-pending=true]").waitFor();
      await page.keyboard.press("Escape");
      await btn("退出沉浸排期").click();
      await btn("保留并退出").click();
      await dialog.waitFor({ state: "hidden" });
    }
    await switchTo(active);
    await dialog.locator("[data-save-pending=true]").waitFor();
    assert.notEqual(requests[0].data.writeId, requests[1].data.writeId);
    for (const i of [winner, 1 - winner]) {
      const { url, data } = requests[i];
      const res = await page.request.post(url, {
        headers: { origin: new URL(url).origin, "x-shixu": "1" },
        data,
      });
      assert.equal(res.status(), i === winner ? 200 : 409);
    }
    await rebase();
    console.log(
      (await dialog.innerText())
        .split("\n")
        .filter((t) => /已保存|核对|重算|调整/.test(t))
        .slice(-5),
    );
    const v3 = await read();
    assert.equal(v3.revision, 3);
    assert.equal(v3.confirmedWrite, requests[winner].data.writeId);
    assert.deepEqual(
      v3.data.projects[1 - winner],
      initial.data.projects[1 - winner],
    );
    assert.deepEqual(
      schedule(
        v3.data.projects[winner].rootTasks[0],
        v3.data.calendar,
      ).slots.map((s) => s.load),
      [0.65, 0.03],
    );
    if (winner === active) {
      assert.ok(await btn("预览更改").isDisabled());
      assert.ok(await btn("撤销").isDisabled());
      assert.deepEqual(await read(), v3);
      return;
    }
    assert.ok(await btn("预览更改").isEnabled());
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    const latest = await read();
    assert.equal(latest.revision, 4);
    assert.deepEqual(latest.data.projects[2], initial.data.projects[2]);
    for (const i of [0, 1]) {
      const loads = schedule(
        latest.data.projects[i].rootTasks[0],
        latest.data.calendar,
      ).slots.map((s) => [s.day, s.load]);
      console.log(i, loads);
      assert.deepEqual(
        loads,
        i === winner
          ? [
              [start, 0.65],
              ["2028-01-02", 0.03],
            ]
          : [
              ["2028-01-02", 0.32],
              ["2028-01-03", 0.36],
            ],
      );
    }
  },
);
