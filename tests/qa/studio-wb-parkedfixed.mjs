import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const start = "2027-12-31";
const fixed = Number(process.env.STUDIO_LEDGER_CENTS || 31);
assert.ok([30, 31, 32].includes(fixed));
const rate = fixed / 100;
const meeting = process.env.STUDIO_LEDGER_MEETING === "1";
if (meeting) assert.ok(fixed <= 31);
const winner = Number(process.env.STUDIO_FIRST_SAVE || 0);
const active = 1 - winner;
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
  async ({ page, row, openStudio, btn, dialog, read, rebase, save }) => {
    page.setDefaultTimeout(15000);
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
    const q = v3.data.projects[2];
    const from = "2028-01-02",
      to = "2028-01-03";
    q.rootTasks.push({
      id: "duty",
      name: "值班",
      owner: "p2",
      start: from,
      rate,
      days: 2 * rate,
    });
    q.studio = {
      order: ["ext", "duty"],
      batches: [],
      fixed: [{ id: "duty", from, to, rate }],
    };
    if (meeting) {
      const projectOut = process.env.STUDIO_PROJECT_ALL !== "1";
      const duty = q.rootTasks.pop();
      q.features = [{ id: "dept", name: "运维", color: 0, tasks: [duty] }];
      const outsider = projectOut ? "p1" : "p2";
      q.rootTasks.push(
        {
          id: "s1",
          name: "交接",
          owner: outsider,
          start: "2028-01-10",
          rate: 1,
          days: 1,
        },
        {
          id: "s2",
          name: "转交",
          owner: outsider,
          start: "2028-01-11",
          rate: 1,
          days: 1,
          predecessors: [{ id: "s1", type: "FS", lag: 0 }],
        },
      );
      q.studio.order.push("s1", "s2");
      q.overheads = [
        {
          id: "meeting",
          name: "值班会议",
          owner: "p2",
          mode: "rate",
          scope: "custom",
          from,
          to: from,
          rate: 0.01,
        },
        {
          id: "outsideMeeting",
          name: "交接会议",
          owner: "p0",
          mode: "rate",
          scope: "custom",
          from,
          to,
          rate: 0.17,
        },
      ];
    }
    await save(v3.data);
    const v4 = await read();
    assert.equal(v4.revision, 4);
    assert.deepEqual(v4.data.projects[2].studio.fixed, [
      { id: "duty", from, to, rate },
    ]);
    await rebase();
    assert.ok(await btn("预览更改").isEnabled());
    await btn("预览更改").click();
    await btn("确认保存").click();
    await dialog.waitFor({ state: "hidden" });
    await page.reload();
    const latest = await read();
    assert.equal(latest.revision, 5);
    assert.deepEqual(latest.data.projects[2], v4.data.projects[2]);
    assert.deepEqual(latest.data.projects[winner], v4.data.projects[winner]);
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
              ...(fixed + Number(meeting) < 32
                ? [[from, (32 - fixed - Number(meeting)) / 100]]
                : []),
              [to, (36 + fixed + Number(meeting)) / 100],
            ],
      );
    }
  },
);
