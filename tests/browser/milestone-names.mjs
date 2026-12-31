import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

function setup(p) {
  const [a, b] = p.rootTasks;
  p.marks = ["ma", "mb"].map((id, color) => ({
    id,
    name: "上线",
    color,
    date: "2027-01-05",
  }));
  Object.assign(a, { owner: "p1", start: "2027-01-04", milestoneId: "ma" });
  Object.assign(b, { owner: "p2", start: "2027-01-04" });
  p.features = [
    { id: "release", name: "发布", tasks: [a], color: 0, milestoneId: "mb" },
  ];
  p.rootTasks = [b];
}

await studio(setup, async ({ btn, page, read }) => {
  const initial = await read();
  page.setDefaultTimeout(9000);
  await btn("退出沉浸排期").click();
  const url = new URL(page.url());
  url.searchParams.set("view", "tree");
  await page.goto(url.href);
  await page.locator('[data-tree-id="a"] .childName').click();
  const editor = page.locator("dialog[open]").first();
  await btn("依赖", editor).click();
  const choice = editor.getByLabel("关联里程碑").locator("option:checked");
  const inherited = editor
    .locator(".relInherited")
    .filter({ hasText: "继承的里程碑" });
  const labels = [await choice.innerText(), await inherited.innerText()];
  await btn("自动排期", editor).click();
  labels.push(await editor.getByText(/默认交期取/).innerText());
  console.log(labels);
  assert.match(labels[0], /上线.*2027-01-05.*ma/);
  assert.match(labels[1], /上线.*mb/);
  assert.match(labels[2], /上线.*ma/);
  assert.deepEqual(await read(), initial);
});

await studio(setup, async ({ dialog, btn, page, read }) => {
  const initial = await read();
  page.setDefaultTimeout(9000);
  const close = () => page.keyboard.press("Escape");
  for (const scale of ["全局", "日"]) {
    await btn(scale).click();
    const marker = dialog.locator(".studioMarks button").first();
    await marker.press("Enter");
    const detail = dialog.locator(".studioScaleDetail");
    const text = "上线 · 2027-01-05（ma）\n上线 · 2027-01-05（mb）";
    assert.equal(await detail.innerText(), text);
    assert.equal(await marker.getAttribute("aria-label"), text);
    await close();
  }
  await btn("退出沉浸排期").click();
  await dialog.waitFor({ state: "hidden" });
  const second = page.locator('[data-timeline-mark="mb"]:visible');
  const menu = page.getByRole("menu", { name: "时间轴操作" });
  for (const keyboard of [false, true]) {
    if (keyboard) await second.press("Shift+F10");
    else await second.click({ button: "right" });
    assert.match(await menu.innerText(), /上线（mb）/);
    await menu.getByRole("menuitem", { name: "编辑里程碑" }).click();
    const editor = page.getByRole("dialog", { name: /编辑里程碑.*mb/ });
    await editor.locator('input[value="上线"]').waitFor();
    await close();
    await editor.waitFor({ state: "hidden" });
  }
  assert.deepEqual(await read(), initial);
  const wrote = page.waitForResponse(
    (res) =>
      res.url().endsWith("/api/plan") &&
      res.request().postDataJSON()?.op === "save",
  );
  await second.press("ArrowRight");
  assert.equal((await wrote).status(), 200);
  const saved = await read();
  const expected = structuredClone(initial.data);
  expected.projects[0].marks[1].date = "2027-01-06";
  assert.deepEqual(saved.data, expected);
  assert.equal(saved.revision, initial.revision + 1);
  await page
    .locator('[data-timeline-mark="mb"][title*="2027-01-06"]')
    .waitFor();
  assert.equal(await second.innerText(), "上线");
});
