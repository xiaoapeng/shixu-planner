import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { withGroup } from "../qa/whitebox-group.mjs";

await withGroup(async ({ group, read, seed, page, url }) => {
  const data = sample();
  data.projects = [
    {
      id: "p",
      name: "项目",
      from: "2027-01-01",
      to: "2027-01-31",
      phases: [],
      marks: [
        { id: "ma", name: "上线", date: "2027-01-05", color: 0 },
        { id: "mb", name: "上线", date: "2027-01-05", color: 1 },
        { id: "mc", name: "上线", date: "2027-01-06", color: 2 },
      ],
      features: [
        { id: "f", name: "研发", tasks: [], color: 0, milestoneId: "mc" },
        {
          id: "g",
          name: "研发",
          parentId: "f",
          tasks: [],
          color: 0,
          milestoneId: "ma",
        },
        {
          id: "h",
          name: "发布",
          parentId: "g",
          color: 0,
          milestoneId: "mb",
          tasks: [
            {
              id: "a",
              name: "部署",
              owner: "p1",
              days: 1,
              rate: 1,
              start: "2027-01-04",
              milestoneId: "ma",
            },
          ],
        },
      ],
      rootTasks: [
        {
          id: "b",
          name: "验收",
          owner: "p1",
          days: 1,
          rate: 1,
          start: "2027-01-05",
          predecessors: [{ id: "a", lag: 0 }],
        },
      ],
    },
  ];
  await seed(data);
  const original = await read();
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "p", view: "tree" }),
  );
  const open = (el) =>
    process.env.WB_MOBILE === "1" ? el.tap() : el.press("Enter");
  await open(page.locator('[data-tree-id="b"] .childName'));
  const editor = page.locator("dialog[open]").first();
  await open(editor.getByRole("button", { name: "依赖", exact: true }));
  const source = editor.locator('[data-peek="a"]').first();
  await open(source);
  const peek = page.locator("dialog[open]:has(.featurePeek)").last();
  await peek.waitFor();
  const marks = peek.locator("p").filter({ hasText: "里程碑" });
  assert.deepEqual(await marks.allInnerTexts(), [
    "里程碑 · 上线 · 2027-01-05（ma）",
    "里程碑 · 上线 · 2027-01-05（mb） · 继承自「发布」",
    "里程碑 · 上线 · 2027-01-05（ma） · 继承自「项目 / 研发 / 研发」",
    "里程碑 · 上线 · 2027-01-06 · 继承自「项目 / 研发」",
  ]);
  await open(peek.getByRole("button", { name: "返回原位置" }));
  await peek.waitFor({ state: "hidden" });
  await source.waitFor();
  assert.deepEqual(await read(), original);
});
