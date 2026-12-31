import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const total = Number(process.env.STUDIO_PAGE_COUNT || 41);
const id = (i) => (i ? "src" + String(i).padStart(3, "0") : "a");
await studio(
  (p) => {
    p.name = "项目";
    const base = p.rootTasks[0];
    const sources = Array.from({ length: total }, (_, i) => ({
      ...base,
      id: id(i),
      name:
        i < 2
          ? "开发"
          : i === 2
            ? "「项目 / 联调→验收」"
            : i === total - 1
              ? "联调→验收"
              : "接口" + i,
      start: "2027-01-04",
      rate: 0.01,
      days: 0.01,
      owner: "p1",
    }));
    p.rootTasks = [
      ...sources,
      {
        ...base,
        id: "last",
        name: "上线",
        owner: "p2",
        start: "2027-01-06",
        predecessors: sources.map((t) => ({ id: t.id, type: "FS", lag: 0 })),
      },
    ];
  },
  async ({ btn, dialog, read }) => {
    const original = await read();
    await btn("依赖 " + total).click();
    const pairs = dialog.locator(".studioPair"),
      search = dialog.getByLabel("搜索依赖", { exact: true }),
      pager = dialog.getByLabel("依赖页码", { exact: true });
    await pairs.first().waitFor();
    const rows = () => pairs.locator("b").allInnerTexts();
    const first = await rows();
    console.log(first.slice(0, 2), first.at(-1));
    assert.equal(first.length, Math.min(total, 40));
    if (total <= 40) {
      assert.equal(await search.count(), 0);
      assert.equal(await pager.count(), 0);
      assert.deepEqual(await read(), original);
      return;
    }
    if (total > 40) {
      await btn("下一页依赖").click();
      const second = await rows();
      console.log(second.length, second.at(-1));
      await pager.selectOption(String(Math.ceil(total / 40)));
      const name = (await rows()).at(-1).split(" → ")[0];
      for (const q of [
        first[0].split(" → ")[0],
        id(total - 1),
        "联调→验收",
        name,
      ]) {
        await search.fill(q);
        console.log(q, await rows());
      }
      const shown = await rows();
      assert.deepEqual(await read(), original);
      const title = name + " → 项目 / 上线";
      assert.ok(shown.includes(title), "复制显示路径应能找到原项");
      const index = shown.indexOf(title);
      await btn("解除依赖", pairs.nth(index)).click();
      await btn("依赖 " + (total - 1)).waitFor();
      await btn("撤销").click();
      await btn("依赖 " + total).waitFor();
      await btn("重做").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.revision, 3);
      assert.deepEqual(
        latest.data.projects[0].rootTasks.at(-1).predecessors,
        original.data.projects[0].rootTasks.at(-1).predecessors.slice(0, -1),
      );
    }
  },
);
