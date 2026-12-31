import assert from "node:assert/strict";
import { memberLabels, pathLabeler } from "../../src/domain/names.ts";
import { dependencyLabels } from "../../src/ui/taskLabels.ts";
const render = (s) =>
  s
    .normalize("NFC")
    .replace(/[\u200b\u2060\ufeff]/gu, "")
    .replace(/[ \n\t]+/gu, " ")
    .trim();
const variants = [
  ["Café", "Cafe\u0301"],
  ["가", "\u1100\u1161"],
  ["が", "か\u3099"],
  ["Å", "A\u030a"],
  ["复 核", "复  核"],
  ["复 核", "复\t核"],
  ["复 核", "复\n核"],
  ...["\u200b", "\u2060", "\ufeff"].map((c) => ["验收", "验" + c + "收"]),
];
const errors = [];
let count = 0;
for (const [a, b] of variants) {
  const rows = ["a", "b"].map((id, i) => ({
    id,
    name: i ? b : a,
    path: "项目 / " + (i ? b : a),
    date: "2027-01-01",
  }));
  const initial = structuredClone(rows);
  const path = pathLabeler(rows);
  const owner = memberLabels(rows);
  const cross = memberLabels(rows.slice(0, 1), rows.slice(1));
  const deps = dependencyLabels(new Map(rows.map((r) => [r.id, r])), rows);
  const labels = {
    path: (r) => path(r).path,
    owner: (r) => owner.get(r.id),
    dependency: (r) => deps.path(r.id),
    short: (r) => deps.path(r.id, true),
    mark: (r) => deps.mark(r.id),
  };
  for (const [kind, label] of Object.entries(labels)) {
    const display = rows.map((r) => render(label(r)));
    count++;
    if (new Set(display).size !== 2) errors.push({ kind, a, b });
  }
  count++;
  if (!render(cross.get("a")).endsWith("编号 a"))
    errors.push({ kind: "version", a, b });
  assert.deepEqual(rows, initial);
}
console.log({
  count,
  failed: errors.length,
  types: [...new Set(errors.map((e) => e.kind))],
  examples: [
    ...new Set(
      errors.map((e) =>
        [...e.b].map((x) => x.codePointAt(0).toString(16)).join(" "),
      ),
    ),
  ],
});
assert.equal(errors.length, 0);
