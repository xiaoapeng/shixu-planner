import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { withGroup } from "./whitebox-group.mjs";
// WB_SIZE controls the external project. WB_UNFROZEN=1 keeps the same tasks without the freeze.
// Each timing entry is [click to request, request duration, click to closing the editor], in ms.
const count = Number(process.env.WB_SIZE || 1000);
await withGroup(async ({ group, api, read, page, url }) => {
  const data = sample(),
    p = data.projects[0];
  data.projects = [p];
  data.calendar = {};
  p.name = "主项目";
  p.features = [];
  p.rootTasks = [
    { id: "a", name: "联调", owner: "", days: 1, start: "", rate: 1 },
  ];
  p.marks = [];
  p.phases = [];
  p.from = "2027-01-01";
  p.to = "2027-03-31";
  const frozen = process.env.WB_UNFROZEN !== "1";
  const q = {
    ...p,
    id: "other",
    name: "外项目",
    ...(frozen ? { freezeUntil: "2027-01-29" } : {}),
    rootTasks: Array.from({ length: count }, (_, i) => ({
      id: "t" + i,
      name: "研发" + i,
      owner: data.people[i % data.people.length].id,
      rate: 0.5,
      days: 10,
      start: "2027-01-04",
    })),
  };
  data.projects.push(q);
  await api("save", {
    data,
    group,
    revision: (await read()).revision,
    action: "隔离测试",
    phaseDependencies: true,
    phaseDeadlines: true,
    studio: true,
  });
  const initial = await read();
  assert.equal(initial.revision, 2);
  page.setDefaultTimeout(40000);
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
  );
  const editor = page.locator("dialog[open]");
  for (let i = 0; i < 3; i++) {
    await page.getByRole("button", { name: "项目设置", exact: true }).click();
    await editor.getByLabel("项目名称", { exact: true }).fill("改名" + i);
    const button = editor.getByRole("button", { name: "保存", exact: true });
    await button.evaluate((el) =>
      el.addEventListener("click", () => performance.mark("saveclick"), {
        once: true,
        capture: true,
      }),
    );
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/plan") &&
        r.request().postDataJSON()?.op === "save",
    );
    await button.click();
    assert.equal((await response).status(), 200);
    await editor.waitFor({ state: "hidden" });
    const timing = await page.evaluate(() => {
      const click = performance.getEntriesByName("saveclick").at(-1).startTime;
      const request = performance
        .getEntriesByType("resource")
        .find((r) => r.name.endsWith("/api/plan") && r.startTime >= click);
      return [
        Math.round(request.startTime - click),
        Math.round(request.duration),
        Math.round(performance.now() - click),
      ];
    });
    console.log({ count, frozen, i, timing });
    const now = await read();
    assert.equal(now.revision, 3 + i);
    assert.equal(now.data.projects[0].name, "改名" + i);
    assert.deepEqual(now.data.projects[1], initial.data.projects[1]);
  }
});
