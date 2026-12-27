import { readFileSync } from "node:fs";
import { posix } from "node:path";
import MarkdownIt from "markdown-it";

// Only these files go into the independent app. Never resolve a reader's URL on disk.
const documents = new Map([
  ["README.md", "readme.html"],
  ["AGENTS.md", "maintenance.html"],
  ["public/api-guide.md", "api.html"],
  ["skills/shixu-planner/SKILL.md", "skill.html"],
  ...[
    "guide",
    "rules",
    "delivery",
    "operations",
    "environment",
    "architecture",
    "roadmap",
    "open-source-comparison",
    "issues",
    "acceptance",
    "hosting-starter",
  ].map((name) => [`docs/${name}.md`, `${name}.html`]),
]);
const screenshots = new Set([
  "docs/images/timeline.png",
  "docs/images/workload.png",
]);
const read = (file, encoding = "utf8") =>
  readFileSync(new URL("../" + file, import.meta.url), encoding);

// Preserve bookmarks to chapters whose display titles have changed.
const oldAnchors = new Map([
  ["docs/rules.md#月度与季度缺口趋势", "月度与季度增援趋势"],
  ["docs/guide.md#3-拆分需求与安排执行项", "3-把需求拆成能算出交期的工作"],
  ["docs/guide.md#未指派负责人的排期", "先定日期后定人"],
  ["docs/guide.md#依赖关系与联动顺延", "调了接口交期联调要跟着动吗"],
  ["docs/guide.md#自动排期", "先排日期稍后再选人"],
  ["docs/guide.md#协调排期与其他工具", "其他排期工具"],
  [
    "docs/roadmap.md#第二阶段-延期影响与交付风险",
    "第二阶段-哪些延期会影响交付",
  ],
  [
    "docs/roadmap.md#第三阶段-负责人推荐与最晚开工日",
    "第三阶段-谁能接最晚何时开始",
  ],
  ["docs/roadmap.md#第四阶段-计划偏差与项目复盘", "第四阶段-为什么偏离原计划"],
  ["docs/roadmap.md#第五阶段-工单与周报协作", "第五阶段-工单和周报如何协作"],
]);

function reader() {
  const md = new MarkdownIt({ html: false });
  const escape = md.utils.escapeHtml;
  md.renderer.rules.heading_open = (tokens, i, options, env, renderer) => {
    const title = tokens[i + 1].content;
    if (tokens[i].tag === "h1") env.title = title;
    const id = title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .trim()
      .replace(/\s+/g, "-");
    tokens[i].attrSet("id", id);
    const anchor = oldAnchors.get(env.file + "#" + id);
    const alias = anchor ? `<span id="${escape(anchor)}"></span>` : "";
    return alias + renderer.renderToken(tokens, i, options);
  };
  md.renderer.rules.image = (tokens, i) => {
    const token = tokens[i];
    const file = token.attrGet("src");
    if (!screenshots.has(file)) return escape(token.content);
    return `<img alt="${escape(token.content)}" src="data:image/png;base64,${read(file, "base64")}">`;
  };
  md.renderer.rules.link_open = (tokens, i, options, env, renderer) => {
    const token = tokens[i];
    const href = token.attrGet("href");
    if (!href.startsWith("#") && !href.startsWith("https://")) {
      const [path, hash] = href.split("#");
      const file = posix.join(posix.dirname(env.file), path);
      const page =
        file === "skills/shixu-planner/references/api.md"
          ? "api.html"
          : documents.get(file);
      // Code paths and loopback URLs are references for the developer's computer.
      if (!page) {
        tokens.slice(i + 1).find((t) => t.type === "link_close").tag = "span";
        return '<span class="reference">';
      }
      token.attrSet("href", page + (hash ? "#" + hash : ""));
    }
    return renderer.renderToken(tokens, i, options);
  };
  return md;
}

export function renderDocs() {
  const md = reader();
  const pages = new Map();
  for (const [file, name] of documents) {
    const env = { file };
    const source = read(file)
      .replace(/^---\n[\s\S]*?\n---\n/, "")
      .replace(/^# <img [^>]+> /, "# ")
      .replace(/^<\/?details>$/gm, "")
      .replace(/^<summary>(.+)<\/summary>$/gm, "### $1")
      .replace(/^> \[!IMPORTANT\]$/gm, "> **注意**")
      .replace(/^> \[!TIP\]$/gm, "> **提示**");
    const body = md.render(source, env);
    pages.set(
      name,
      `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${md.utils.escapeHtml(env.title)} · 时序文档</title>
<link rel="icon" href="/favicon.svg">
<link rel="stylesheet" href="docs.css">
</head><body>
<header><nav><a href="readme.html">时序文档</a><a href="guide.html">上手指南</a><a href="/">返回工作台</a></nav></header>
<main id="top">${body}</main>
<footer><a href="#top">回到顶部 ↑</a></footer>
</body></html>`,
    );
  }
  return pages;
}
