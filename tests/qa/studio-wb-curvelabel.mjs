import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
import { schedule } from "../../src/domain/plan.ts";
const failures = [];
for (const literal of process.env.STUDIO_SPACES
  ? ["double", "tab", "line", "folder", "paths"]
  : [false, true, "path"])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[0].name = p.rootTasks[2].name = "交付";
      p.rootTasks[1].name = literal ? "交付 · 编号 a" : "交付";
      Object.assign(p.rootTasks[0], {
        owner: "p2",
        start: p.from,
        profile: [0.25, 0.75],
      });
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        studio: undefined,
        rootTasks: [
          {
            ...p.rootTasks[3],
            id: "ext",
            owner: "p2",
            start: p.from,
            days: 0.4,
            rate: 0.4,
          },
        ],
      });
      if (process.env.STUDIO_SPACES) {
        const [a, b, c, d] = p.rootTasks;
        a.name = "交 付";
        b.name =
          "交" +
          ({ double: "  ", tab: "\t", line: "\n" }[literal] ?? "  ") +
          "付";
        c.name = "验收";
        if (literal === "folder" || literal === "paths") {
          a.name = "交付";
          b.name = literal === "paths" ? "交付" : "平  台 / 交付";
          if (literal === "folder") c.name = "交付";
          p.rootTasks = [];
          p.features = [
            { id: "left", name: "平 台", tasks: [a], color: 0 },
            { id: "right", name: "平  台", tasks: [b, c, d], color: 1 },
          ];
        }
      }
      if (literal === "path") {
        const [a, b, c, d] = p.rootTasks;
        b.name = "平台 / 交付";
        p.rootTasks = [];
        p.features = [
          { id: "left", name: "平台", tasks: [a], color: 0 },
          { id: "right", name: "组件", tasks: [b, c, d], color: 1 },
        ];
      }
    },
    async ({ row, btn, dialog, read, page }) => {
      const initial = await read();
      await row("a").locator(".studioRank").press("ArrowDown");
      await row("a").locator(".studioName").click();
      await btn("按余量重排").click();
      await btn("预览更改").click();
      const preview = await dialog.locator(".studioPanelBody").innerText();
      const ranks = (
        await dialog
          .locator(".studioDiff")
          .filter({ hasText: "优先级" })
          .locator("div")
          .allInnerTexts()
      ).map((s) => s.replace(/\s*[12] → [12]$/, ""));
      console.log({ literal, preview, ranks });
      if (new Set(ranks).size !== 2) failures.push(literal);
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      const latest = await read();
      assert.equal(latest.revision, 3);
      assert.deepEqual(latest.data.projects[1], initial.data.projects[1]);
      const p = latest.data.projects[0];
      assert.deepEqual(p.studio.order, [..."bacd"]);
      assert.deepEqual(
        schedule(p.rootTasks[0] ?? p.features[0].tasks[0], {}).slots.map(
          (s) => s.load,
        ),
        [0.6, 0.4],
      );
      await btn("排期工具", page).click();
      await btn("查看历史版本", page).click();
      const history = page
        .locator(".versionDiff article")
        .filter({ hasText: "开发逐日投入" });
      await history.waitFor();
      const headings = await page
        .locator(".versionDiff article")
        .filter({ hasText: "排期优先级" })
        .locator("b")
        .allInnerTexts();
      console.log({ headings });
      if (new Set(headings).size !== 2) failures.push(["history", literal]);
      console.log(await history.innerText());
      assert.match(await history.innerText(), /0.25 → 0.6/);
    },
  );
assert.deepEqual(failures, []);
