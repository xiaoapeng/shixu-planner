import assert from "node:assert/strict";
import { studio } from "../qa/studio-wb-fixture.mjs";

function setup(p, data, total) {
  const [a, b] = p.rootTasks;
  const sources = Array.from({ length: total }, (_, i) => ({
    ...a,
    id: "src" + i,
    name:
      i < 2
        ? "开发"
        : total > 40 && i === 2
          ? "接口「联调」验收"
          : total > 40 && i === 3
            ? "接口「「联调」」验收"
            : "接口" + i,
    start: "2027-01-04",
    owner: "p1",
    days: 0.01,
    rate: 0.01,
  }));
  data.projects.push({
    ...p,
    id: "external",
    name: "外部",
    rootTasks: sources,
  });
  p.rootTasks = [
    {
      ...a,
      name: "上线",
      start: "2027-01-04",
      owner: "p2",
      predecessors: sources.map(({ id }) => ({ id, lag: 0 })),
    },
    {
      ...b,
      name: "W".repeat(75),
      start: "2027-01-04",
      owner: "p0",
      predecessors: [{ id: a.id, lag: 0 }],
    },
  ];
}

async function exercise({ btn, dialog, page, row, read }, total) {
  const mobile = process.env.WB_MOBILE === "1";
  const click = (el) => (mobile ? el.tap() : el.press("Enter"));
  const original = await read();
  const trigger = btn("2 项需核对");
  await click(trigger);
  const panel = dialog.locator(".studioPanelBody");
  const entries = panel.locator(".studioListBtn");
  assert.equal(await entries.count(), 2);
  const verifyVisible = async () => {
    const state = await panel.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const second = el.querySelectorAll(".studioListBtn")[1];
      const r = second.getBoundingClientRect();
      return {
        width: el.clientWidth,
        full: el.scrollWidth,
        top: r.top - rect.top,
        bottom: r.bottom - rect.top,
        height: rect.height,
        hit: second.contains(
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
        ),
      };
    });
    assert.ok(
      state.full <= state.width + 1 &&
        state.hit &&
        state.bottom <= state.height + 1,
      JSON.stringify(state),
    );
    console.log({ total, ...state });
  };
  await verifyVisible();
  const toggle = panel.getByRole("button", { name: /上线.*条原因/ });
  if (total > 3) {
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    const last = "接口" + (total - 1);
    assert.ok(!(await entries.first().innerText()).includes(last));
    await click(toggle);
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    const reasons = panel.getByRole("listitem");
    assert.equal(await reasons.count(), Math.min(40, total));
    assert.notEqual(
      await reasons.nth(0).innerText(),
      await reasons.nth(1).innerText(),
    );
    if (total > 40) {
      const search = panel.getByLabel("搜索风险原因", { exact: true });
      const single = await reasons.nth(2).innerText();
      const double = await reasons.nth(3).innerText();
      await search.fill("接口「联调」验收");
      assert.deepEqual(await reasons.allInnerTexts(), [single]);
      await search.fill("接口「「联调」」验收");
      assert.deepEqual(await reasons.allInnerTexts(), [single, double]);
      await search.fill(single);
      assert.deepEqual(await reasons.allInnerTexts(), [single]);
      await search.fill("");
      const pages = panel.getByLabel("风险原因页码", { exact: true });
      await pages.selectOption(String(Math.ceil(total / 40)));
      assert.ok((await reasons.last().innerText()).includes(last));
      await search.fill("缺席项");
      assert.equal(await reasons.count(), 0);
      await search.fill(last + " 2027-01-05");
      assert.equal(await reasons.count(), 1);
      assert.ok((await reasons.first().innerText()).includes(last));
      assert.equal(await pages.inputValue(), "1");
      await search.press("Escape");
      assert.equal(await search.inputValue(), "");
      assert.equal(await reasons.count(), 40);
    } else assert.ok((await reasons.last().innerText()).includes(last));
    assert.ok(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await click(toggle);
    assert.equal(await reasons.count(), 0);
    await verifyVisible();
  } else {
    assert.equal(await toggle.count(), 0);
    assert.ok((await entries.first().innerText()).includes("接口2"));
  }
  if (!mobile) {
    await entries.first().focus();
    const tab = () =>
      page.keyboard.press(
        process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab",
      );
    await tab();
    if (total > 3) {
      assert.ok(await toggle.evaluate((el) => el === document.activeElement));
      await tab();
    }
    assert.ok(
      await entries.last().evaluate((el) => el === document.activeElement),
    );
    await page.keyboard.press("Enter");
  } else await click(entries.last());
  await entries.first().waitFor({ state: "hidden" });
  const selected = row("b").locator(".studioName");
  assert.equal(await selected.getAttribute("aria-current"), "true");
  await page.waitForFunction(
    () =>
      document.activeElement ===
      document.querySelector('[data-studio-task="b"] .studioName'),
  );
  assert.deepEqual(await read(), original);
}
async function inherited() {
  await studio(
    (p) => {
      const [a, b] = p.rootTasks;
      const predecessors = [{ id: b.id, lag: 0 }];
      Object.assign(a, {
        name: "验收",
        owner: "p0",
        start: "2027-01-04",
        predecessors,
      });
      Object.assign(b, { name: "开发", owner: "p1", start: "2027-01-04" });
      p.rootTasks = [b];
      p.features = [
        { id: "parent", name: "发布", tasks: [a], color: 0, predecessors },
      ];
    },
    async ({ dialog, btn, page, row, read, openStudio }) => {
      const click = (el) =>
        process.env.WB_MOBILE === "1" ? el.tap() : el.press("Enter");
      const initial = await read();
      const inherited = "开发（继承自「发布」）";
      const status = dialog.locator(".studioStatus > span");
      await click(row("a").locator(".studioName"));
      assert.ok(
        (await status.getAttribute("title")).includes("开发、" + inherited),
      );
      const notes = dialog.locator(".studioInspector .studioWarn");
      assert.equal(new Set(await notes.allInnerTexts()).size, 2);
      await click(btn("查看 1 条上级前置"));
      assert.match(
        await dialog.locator(".studioInherited").innerText(),
        /开发.*继承自「发布」.*完成后开始/,
      );
      assert.equal(await dialog.locator(".studioInherited button").count(), 1);
      await page.keyboard.press("Escape");
      await click(btn("依赖 1"));
      assert.equal(await btn("解除依赖").count(), 1);
      await click(btn("解除依赖"));
      await click(btn("预览更改"));
      const preview = await dialog.locator(".studioDiff").innerText();
      assert.match(preview, /直接前置.*→ 无/s);
      assert.match(preview, /上级前置仍生效.*开发.*发布/s);
      assert.deepEqual(await read(), initial);
      await click(btn("确认保存"));
      await dialog.waitFor({ state: "hidden" });
      const saved = await read();
      const parent = saved.data.projects[0].features[0];
      assert.deepEqual(
        parent.predecessors,
        initial.data.projects[0].features[0].predecessors,
      );
      assert.equal(parent.tasks[0].predecessors?.length ?? 0, 0);
      await openStudio();
      await click(btn("1 项需核对"));
      const entry = dialog.locator(".studioListBtn");
      assert.match(await entry.innerText(), /开发.*继承自「发布」.*2027-01-05/);
      await click(entry);
      assert.ok(
        (await status.getAttribute("title")).includes("前置 · " + inherited),
      );
      assert.deepEqual(await read(), saved);
    },
  );
}

const prior = process.env.WB_MOBILE;
try {
  for (const mobile of ["0", "1"]) {
    process.env.WB_MOBILE = mobile;
    await inherited();
  }
  for (const [width, height, total] of [
    [568, 320, 400],
    [390, 844, 400],
    [1280, 800, 400],
    [320, 640, 41],
    [1280, 800, 3],
    [1280, 800, 4],
  ]) {
    process.env.WB_MOBILE = width < 800 ? "1" : "0";
    await studio(
      (p, d) => setup(p, d, total),
      async (context) => {
        await context.page.setViewportSize({ width, height });
        await exercise(context, total);
      },
    );
  }
} finally {
  if (prior === undefined) delete process.env.WB_MOBILE;
  else process.env.WB_MOBILE = prior;
}
