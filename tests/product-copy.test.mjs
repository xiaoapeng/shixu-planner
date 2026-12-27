import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";

const source = (file) =>
  readFileSync(new URL("../" + file, import.meta.url), "utf8");
const ui = readdirSync(new URL("../src/ui/", import.meta.url))
  .filter((name) => /\.tsx?$/.test(name))
  .map((name) => ["src/ui/" + name, source("src/ui/" + name)]);

test("界面、使用指南与项目说明使用一致的单位和排期术语", () => {
  const files = [
    ...ui,
    ...[
      "README.md",
      "docs/guide.md",
      "docs/rules.md",
      "public/api-guide.md",
    ].map((file) => [file, source(file)]),
  ];
  const outdated = files.flatMap(([path, text]) => {
    const phrases = text.match(
      /人天|预览自动排期|人选与倒排|智能排期|排期决策|安排这一项|卡在哪里|这个组还没有项目|排不下的部分|从这天到目标日/g,
    );
    return phrases ? [path + " " + [...new Set(phrases)].join("、")] : [];
  });
  assert.deepEqual(outdated, []);
});
test("试排策略名称与使用指南一致", () => {
  for (const text of ["优先保障交期", "减少延期", "减少调整"]) {
    assert.ok(source("src/ui/Coordination.tsx").includes(text), text);
    assert.ok(source("docs/guide.md").includes(text), text);
  }
});
