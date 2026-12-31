import assert from "node:assert/strict";
import { receiptAction } from "../../src/ui/studio/receipt.ts";
const labels = new Map();
const add = (value) => labels.set("item" + labels.size, value);
for (const word of [
  "前",
  "中",
  "后",
  "无",
  "…",
  "接口（a）",
  "「前」",
  "测试 · 开发准出",
]) {
  add(word);
  for (const joiner of [
    "、",
    " → ",
    "，后续任务 ",
    " / ",
    "「",
    "」",
    "…",
    " · ",
    "，",
    "「「",
    "」」",
    "、→、",
  ]) {
    add(word + joiner + "后");
  }
}
assert.equal(new Set(labels.values()).size, labels.size);
const label = (id) => labels.get(id);
let checked = 0;
const extra = {
  assign: { owner: "p2" },
  move: { start: "2027-01-04" },
  effort: { days: 1 },
  fix: { owner: "p2", from: "2027-01-04", to: "2027-01-04", rate: 1 },
  split: { mode: "all" },
};
for (const kind of [
  "effort",
  "fix",
  "split",
  "link",
  "unlink",
  "merge",
  "priority",
  "assign",
  "release",
  "move",
]) {
  const seen = new Set();
  const check = (cmd) => {
    const text = receiptAction({ ...extra[kind], ...cmd }, label);
    assert.ok(!seen.has(text), JSON.stringify({ cmd, text }));
    seen.add(text);
    checked++;
  };
  for (const id of labels.keys()) {
    if (["effort", "fix", "split"].includes(kind)) {
      check({ kind, id });
      continue;
    }
    if (["assign", "release", "move"].includes(kind))
      check({ kind, ids: [id] });
    for (const target of labels.keys()) {
      if (id === target) continue;
      check(
        ["link", "unlink", "merge", "priority"].includes(kind)
          ? { kind, id, target }
          : { kind, ids: [id, target] },
      );
    }
  }
}
assert.equal(checked, 75608);
console.log({ labels: labels.size, checked });
