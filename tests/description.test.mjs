import test from "node:test";
import assert from "node:assert/strict";
import { renderDescription } from "../src/ui/markdown.ts";
test("特性 Markdown 保留标题列表、表格、换行和强调，禁用原始 HTML、脚本链接和远程图片", () => {
  const html = renderDescription(
    "## 目标\n\n- **完成**\n- 复核\n\nA|B\n---|---\n1|2\n\n<script>alert(1)</script>\n![说明](https://example.org/a.jpg) [链接](https://example.org) [坏](javascript:alert(1))",
  );
  for (const tag of [
    "<h2>",
    "<strong>",
    "<ul>",
    "<table>",
    "<br",
    "说明",
    "noopener",
  ])
    assert.ok(html.includes(tag), tag);
  assert.doesNotMatch(html, /<script|<img|href="javascript/i);
});
test("预览与只读描述显示任务清单，完成状态不能在预览里误改",()=>{
  const html=renderDescription("* [x] 已验收\n* [ ] 待复核");
  const boxes=html.match(/<input\b[^>]+>/g)??[];
  assert.equal(boxes.length,2);
  for(const box of boxes)assert.match(box,/disabled/);
  assert.match(boxes[0],/checked/);
  assert.doesNotMatch(boxes[1],/checked/);
});
