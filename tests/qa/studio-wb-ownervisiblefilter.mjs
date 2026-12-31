import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const names = ["周宁", "周\u200b宁", "Café", "Cafe\u0301"];
await studio(
  (_, data) => {
    data.people = data.people.slice(0, names.length);
    data.people.forEach((x, i) => {
      x.name = names[i];
      x.role = ["研\u200b发工程师", "研发工程师", "终端", "测试"][i];
      x.skills = [
        { name: ["SQL", "Java", "Cafe\u0301调试", "Café调试"][i], level: 4 },
      ];
    });
  },
  async ({ row, dialog, read }) => {
    const before = await read();
    assert.deepEqual(
      before.data.people.map((p) => p.name),
      names,
    );
    await row("a").locator(".studioPick").click();
    const field = dialog.getByLabel("搜索负责人");
    const result = async () =>
      dialog
        .locator(".studioAssignRow")
        .evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")));
    await field.waitFor();
    const all = await result();
    console.log(all);
    assert.equal(all.length, 4);
    const errors = [];
    for (const [i, query] of [
      ...names,
      "研发工程师",
      "研\u200b发工程师",
      "CAFÉ调试",
      "CAFE\u0301调试",
    ].entries()) {
      await field.fill(query);
      const actual = await result();
      const index = i % 4;
      const expected = all.slice(index - (index % 2), index - (index % 2) + 2);
      if (JSON.stringify(actual) !== JSON.stringify(expected))
        errors.push({ query, actual, expected });
    }
    for (const [i, p] of before.data.people.entries()) {
      await field.fill(p.id);
      assert.deepEqual(await result(), [all[i]]);
    }
    for (const q of ["p", "\u200b", "  "]) {
      await field.fill(q);
      if ((await result()).length !== 4)
        errors.push({ query: q, actual: await result() });
    }
    await field.press("Escape");
    assert.deepEqual(await result(), all);
    assert.deepEqual((await read()).data, before.data);
    console.log(errors);
    assert.equal(errors.length, 0);
  },
);
