import assert from "node:assert/strict";
import { memberLabels } from "../../src/domain/names.ts";
import { comparedWorkLabels } from "../../src/domain/workLabels.ts";
const collapse = (name) => name.replace(/[ \r\n\f\t]+/g, " ").trim();
const pool = [
  "验收",
  "验 收",
  "验  收",
  "验 \t收",
  "验\n收",
  "验收 · 编号 a",
  "项目 / 验收",
  "项目 / 验 收",
  "项目 / 验  收",
  "项目 / 公共投入 / 验收",
  "公共投入 / 验收",
  "未指派",
  "已移除成员",
  "「验收」 · 编号 b",
];
const project = (a, b, c) => ({
  projects: [
    {
      id: "p",
      name: "项目",
      features: [],
      rootTasks: [
        { id: "a", name: a },
        { id: "b", name: b },
      ],
      overheads: [{ id: "c", name: c }],
    },
  ],
});
const persons = (a, b) => [
  { id: "p0", name: a },
  { id: "p2", name: b },
];
let pairs = 0;
function check(entries) {
  const seen = new Map();
  for (const [id, label] of entries) {
    const short = collapse(label);
    if (seen.has(short)) assert.equal(id, seen.get(short), short);
    seen.set(short, id);
  }
}
for (const a of pool)
  for (const b of pool)
    for (const c of pool)
      for (const d of pool) {
        const first = persons(a, b),
          second = persons(c, d);
        const labels = [
          ...memberLabels(first, second),
          ...memberLabels(second, first),
          ["", "未指派"],
          ["removed", "已移除成员"],
        ];
        check(labels);
        const [before, after] = comparedWorkLabels(
          project(a, b, "验收"),
          project(c, d, "验收"),
        );
        const rows = [...before, ...after];
        check(rows.map(([id, t]) => [id, t.path]));
        check(rows.map(([id, t]) => [id, t.repeated ? t.path : t.name]));
        pairs++;
      }
console.log({ pairs });
