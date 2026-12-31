import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

function setup(project, data, conflict) {
  const [base, other] = project.rootTasks;
  const sources = Array.from({ length: 400 }, (_, i) => ({
    ...base,
    id: "src" + String(i).padStart(3, "0"),
    name: i < 2 ? "开发" : i === 399 ? "联调→验收" : "接口" + i,
    owner: "p1",
    days: 0.01,
    rate: 0.01,
    start: "2027-01-04",
  }));
  data.projects.push({
    ...project,
    id: "extern",
    name: "外部",
    rootTasks: sources,
  });
  project.rootTasks = [
    {
      ...base,
      name: "上线",
      description: "上线前核对清单",
      start: conflict ? "2027-01-04" : "2027-01-06",
      owner: "p2",
      predecessors: sources.map(({ id }) => ({ id, type: "FS", lag: 0 })),
    },
    {
      ...other,
      name: "独立项",
      start: "2027-01-07",
      owner: "p0",
      predecessors: [{ id: "src000", lag: 0 }],
    },
  ];
}

async function check({ page, dialog, btn, row, read }, conflict) {
  const original = await read();
  const open = (el) =>
    process.env.WB_MOBILE === "1" ? el.tap() : el.press("Enter");
  await open(row("a").locator(".studioName"));
  const body = dialog.locator(".studioInspectorBody");
  const description = body.locator(".mdPreview");
  assert.match(await description.innerText(), /上线前核对清单/);
  const position = await body.evaluate((el) => ({
    links: el.querySelectorAll(".studioInspectorLinks p").length,
    warnings: el.querySelectorAll(".studioWarn").length,
    height: el.clientHeight,
    scrollTop: el.scrollTop,
    bottom: Math.round(
      el.querySelector(".mdPreview p").getBoundingClientRect().bottom -
        el.getBoundingClientRect().top,
    ),
  }));
  assert.equal(position.links, 0);
  assert.equal(position.scrollTop, 0);
  assert.ok(
    position.bottom <= position.height + 1,
    "首屏应完整显示需求描述首行 " + JSON.stringify(position),
  );
  const inspector = dialog.locator(".studioInspector");
  assert.match(await inspector.innerText(), /前置\s*400\s*·\s*后续\s*0/);
  if (conflict) {
    const warnings = inspector.locator(".studioWarn");
    assert.equal(position.warnings, 0);
    await open(btn("查看 400 条风险", inspector));
    assert.equal(await warnings.count(), 400);
    const last = warnings.filter({ hasText: "联调→验收" });
    await last.scrollIntoViewIfNeeded();
    const collapse = btn("收起 400 条风险", inspector);
    assert.ok(
      await collapse.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        return button.contains(
          document.elementFromPoint(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2,
          ),
        );
      }),
      "滚到风险末尾仍可直接收起",
    );
    await open(collapse);
    assert.equal(await warnings.count(), position.warnings);
  } else assert.equal(position.warnings, 0);
  const related = btn("查看相关依赖（400）");
  await related.waitFor();
  await open(related);
  const pairs = dialog.locator(".studioPair");
  await pairs.first().waitFor();
  assert.equal(await pairs.count(), 40);
  assert.equal(await btn("解除依赖").count(), 0);
  const search = dialog.getByLabel("搜索依赖", { exact: true });
  await search.fill("src399");
  assert.match(await pairs.innerText(), /联调→验收.*→.*上线/s);
  assert.equal(await btn("解除依赖").count(), 0);
  await search.fill("独立项");
  await dialog.getByText(/没有匹配的依赖/).waitFor();
  assert.equal(await pairs.count(), 0);
  await page.keyboard.press("Escape");
  assert.equal(await search.inputValue(), "");
  await page.keyboard.press("Escape");
  await search.waitFor({ state: "hidden" });
  await open(btn("退出沉浸排期"));
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await read(), original);
}

async function mixedDirections() {
  await studio(
    (project) => {
      const [a, b, c, d] = project.rootTasks;
      a.predecessors = [
        { id: b.id, lag: 0 },
        { id: c.id, lag: 0 },
      ];
      d.predecessors = [{ id: a.id, lag: 0 }];
      project.rootTasks.push({ ...d, id: "e", name: "任务e" });
    },
    async ({ row, btn, dialog }) => {
      await row("a").locator(".studioName").press("Enter");
      const links = dialog.locator(".studioInspectorLinks");
      assert.match(await links.innerText(), /前置\s*2\s*·\s*后续\s*2/);
      await btn("查看相关依赖（4）").press("Enter");
      await dialog.locator(".studioPair").first().waitFor();
      assert.equal(await dialog.locator(".studioPair").count(), 4);
    },
  );
}

const original = process.env.WB_MOBILE;
try {
  for (const mobile of ["1", "0"]) {
    process.env.WB_MOBILE = mobile;
    for (const conflict of [true, false])
      await studio(
        (p, data) => setup(p, data, conflict),
        (ctx) => check(ctx, conflict),
      );
    if (mobile === "0") await mixedDirections();
  }
} finally {
  if (original === undefined) delete process.env.WB_MOBILE;
  else process.env.WB_MOBILE = original;
}
console.log(
  "桌面和 390px 触屏的详情精简展示 400 条前置，相关搜索排除其他任务，跨项目关系受保护",
);
