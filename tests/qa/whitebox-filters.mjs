import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ group, read, seed, api, page, url }) => {
  const data = sample(),
    p = data.projects[0];
  data.projects = [p];
  p.features = [];
  const t = {
    name: "开发",
    id: "dual",
    owner: "p0",
    days: 2,
    rate: 1,
    start: "2027-01-04",
  };
  const evt = {
    ...t,
    days: 0,
    owner: "",
    mode: "event",
    name: "上线",
    id: "evt",
  };
  p.rootTasks = [
    {
      ...t,
      delivery: { testDays: 1, repair: 0, unit: "work", strategy: "after" },
    },
    evt,
    {
      ...evt,
      mode: "wait",
      waitDays: 2,
      waitUnit: "calendar",
      name: "等待",
      id: "wait",
    },
    { ...evt, mode: "unknown", start: "", name: "待估", id: "unknown" },
    { ...t, id: "plain", name: "常规", owner: "" },
  ];
  await seed(data);
  const s = await read();
  await api("bind", {
    group,
    account: s.me.id,
    person: "p0",
    revision: s.revision,
  });
  await api("progress", {
    group,
    task: "dual",
    status: "blocked",
    note: "待确认",
    revision: (await read()).revision,
  });
  for (const view of ["tree", "schedule"]) {
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: "alpha", view }),
    );
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await btn("筛选").click();
    const dlg = page.getByRole("dialog");
    for (const [key, expected] of [
      ["受阻", 1],
      ["未指派", 4],
    ]) {
      const option = dlg.getByRole("button", { name: key, exact: true });
      const badge = Number(await option.locator("small").innerText());
      await option.click();
      const status = await dlg.locator(".filterFooter strong").innerText();
      console.log({ view, key, badge, status, expected });
      assert.equal(badge, expected, view + " " + key + " 选项计数");
      assert.equal(
        parseInt(status, 10),
        expected,
        view + " " + key + " 筛选结果",
      );
      await option.click();
    }
  }
});
