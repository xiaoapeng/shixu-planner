import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { withGroup } from "./whitebox-group.mjs";
await withGroup(async ({ page, group, seed, read, url }) => {
  const d = sample(),
    p = d.projects[0];
  d.projects = [p];
  p.features = [];
  p.phases = [];
  p.marks = [];
  p.rootTasks = [
    {
      name: "联调",
      id: "a",
      owner: "p1",
      start: "2027-01-04",
      days: 1,
      rate: 1,
    },
  ];
  await seed(d);
  p.review = { original: 2, baseline: 2 };
  await seed(d);
  const before = await read();
  assert.equal(before.revision, 3);
  const canonical = process.env.STUDIO_DUAL_CANONICAL === "1";
  let changed = 0;
  await page.route("**/api/plan", async (route) => {
    const req = route.request();
    if (req.postDataJSON().op !== "read" || canonical) return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    if (body.revision === 3 && body.data?.projects[0]?.review) {
      body.data.projects[0].review = { baseline: 2, original: 2 };
      changed++;
    }
    return route.fulfill({ response, json: body });
  });
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
  );
  const editor = page.locator("dialog[open]");
  const btn = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true });
  await btn("项目设置").click();
  await editor.getByLabel("项目名称", { exact: true }).fill("改名");
  await btn("保存", editor).click();
  await editor.waitFor({ state: "hidden" });
  const saved = await read();
  assert.equal(saved.revision, 4);
  assert.deepEqual(saved.data.projects[0].review, p.review);
  await page.keyboard.press("Control+z");
  await page
    .getByText(/撤销上次修改.*已保存/)
    .first()
    .waitFor();
  const back = await read();
  assert.equal(back.revision, 5);
  assert.deepEqual(back.data, before.data);
  const redo = btn("重做");
  console.log({
    canonical,
    changed,
    redo: await redo.count(),
    keys: Object.keys(saved.data.projects[0].review),
  });
  assert.ok(canonical || changed);
  assert.equal(await redo.count(), 1);
  await redo.click();
  await page
    .getByText(/重做上次修改.*已保存/)
    .first()
    .waitFor();
  assert.deepEqual((await read()).data, saved.data);
});
