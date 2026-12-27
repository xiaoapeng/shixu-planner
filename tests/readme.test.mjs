import assert from "node:assert/strict";
import test from "node:test";
import { renderDocs } from "../portable/docs.mjs";

test("手机 README 包含两张样例图、窄屏布局和完整章节", () => {
  const html = renderDocs().get("readme.html");
  assert.match(html, /name="viewport"/);
  assert.match(html, /时序 · 研发项目排期与人力规划/);
  assert.match(html, /id="试排一次跨项目冲突"/);
  assert.match(html, /id="开发与验证"/);
  assert.equal(html.match(/src="data:image\/png;base64,/g)?.length, 2);
  assert.doesNotMatch(html, /&lt;summary|\[!TIP\]|href="http:\/\/127\.0\.0\.1/);
});

test("手机 README 可进入产品路线图，并在路线图与开源调研之间往返", () => {
  const pages = renderDocs();
  assert.ok(pages.get("readme.html").includes('href="roadmap.html"'));
  assert.match(pages.get("roadmap.html"), /href="open-source-comparison.html"/);
  assert.match(pages.get("open-source-comparison.html"), /href="roadmap.html"/);
});

test("说明页的内部链接和章节锚点均有效，不提供仓库文件下载", () => {
  const pages = renderDocs();
  assert.match(pages.get("readme.html"), /href="guide.html"/);
  for (const [name, html] of pages) {
    assert.doesNotMatch(html, /<script|<iframe|src="https?:/i);
    for (const [, href] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      if (href === "/" || href.startsWith("https://")) continue;
      const [file, fragment] = href.split("#");
      const target = pages.get(file || name);
      assert.ok(target, name + " → " + href);
      if (fragment)
        assert.ok(
          target.includes('id="' + decodeURIComponent(fragment) + '"'),
          name + " → " + href,
        );
    }
  }
});

test("使用指南保留原有依赖章节的书签", () => {
  const guide = renderDocs().get("guide.html");
  assert.ok(guide.includes('id="调了接口交期联调要跟着动吗"'));
  assert.ok(guide.includes('id="依赖关系与联动顺延"'));
});
