import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { withGroup } from "../qa/whitebox-group.mjs";

await withGroup(async ({ group, read, seed, page, url }) => {
  const data = sample();
  data.calendar = {};
  const task = (id, name, start, ...sources) => ({
    id,
    name,
    start,
    owner: "p1",
    rate: 1,
    days: 1,
    predecessors: sources.map((id) => ({ id, lag: 0 })),
  });
  data.projects = [
    {
      id: "p",
      name: "项目",
      from: "2027-01-01",
      to: "2027-01-31",
      marks: [],
      phases: [],
      features: [
        {
          id: "g",
          name: "发布",
          color: 0,
          predecessors: [{ id: "d", lag: 0 }],
          tasks: [task("a", "验收", "2027-01-06", "c", "e")],
        },
      ],
      rootTasks: [
        task("c", "开发", "2027-01-04"),
        task("d", "开发", "2027-01-01"),
        task("e", "开发（c）", "2027-01-05"),
        task("b", "上线", "2027-01-07", "a"),
        task("f", "上线", "2027-01-08", "g"),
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
  await open(editor.locator('[data-peek="a"]').first());
  const peek = page.locator("dialog[open]:has(.featurePeek)").last();
  await peek.waitFor();
  for (const [id, name, day, via] of [
    ["c", "开发（c）", "04"],
    ["d", "开发（d）", "01", "继承自「发布」"],
    ["e", "开发（c）（e）", "05"],
    ["b", "上线（b）", "07"],
    ["f", "上线（f）", "08", "通过「发布」"],
  ]) {
    const path = "项目 / " + name;
    const row = peek
      .locator(".peekRule")
      .filter({ has: page.locator('[data-peek="' + id + '"]') });
    const button = row.getByRole("button");
    assert.equal(await button.innerText(), path);
    assert.equal(await button.getAttribute("aria-label"), "查看特性 · " + path);
    assert.equal(await button.getAttribute("title"), "查看 " + path);
    assert.equal(
      await button.evaluate(
        (el) =>
          document.getElementById(el.getAttribute("aria-describedby"))
            ?.innerText,
      ),
      await row.locator("p").innerText(),
    );
    if (via) assert.ok((await row.innerText()).includes(via));
    else assert.doesNotMatch(await row.innerText(), /继承自|通过/u);
    await open(button);
    await peek.getByRole("heading", { name, exact: true }).waitFor();
    assert.equal(
      await peek.locator(".peekStats b").first().innerText(),
      "2027-01-" + day,
    );
    await open(peek.locator(".peekPrev"));
    await button.waitFor();
    assert.ok(await button.evaluate((el) => document.activeElement === el));
  }
  await open(peek.getByRole("button", { name: "返回原位置" }));
  await peek.waitFor({ state: "hidden" });
  assert.deepEqual(await read(), original);
});
