import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const literal = process.env.STUDIO_LITERAL_LOOKUP !== "0";
await studio(
  (p) => {
    p.name = "项目";
    p.rootTasks.forEach(
      (t, i) =>
        (t.name = ["开发", "开发", literal ? "开发（a）" : "评审", "验收"][i]),
    );
  },
  async ({ btn, page, read }) => {
    await btn("退出沉浸排期").click();
    await btn("特性树", page).click();
    await page.locator('[data-tree-id="d"] .childName').click();
    const editor = page.locator("dialog[open]");
    await btn("依赖", editor).click();
    await btn("按树多选", editor).click();
    const input = editor.getByLabel("搜索前置项"),
      rows = editor.locator(".relPick input[type=checkbox]");
    const labels = () =>
      rows.evaluateAll((nodes) =>
        nodes.map((n) => n.getAttribute("aria-label")),
      );
    await input.waitFor();
    const all = await labels();
    console.log(all);
    const target = all.find((t) => t.endsWith("/ 开发（a）"));
    assert.ok(target);
    const missed = [];
    for (const term of [target, target.split(" / ").at(-1), "开发", "a"]) {
      await input.fill(term);
      const hits = await labels();
      console.log({ term, hits });
      if (!hits.includes(target)) missed.push(term);
    }
    await input.fill("");
    assert.deepEqual(await labels(), all);
    assert.equal((await read()).revision, 2);
    assert.deepEqual(missed, []);
  },
);
