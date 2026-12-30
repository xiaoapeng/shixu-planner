import assert from "node:assert/strict";
import { carryBatchStarts } from "../../src/ui/studio/assignment.ts";
const ids = [..."abcde"];
const permutations = (letters) =>
  letters.length === 0
    ? [[]]
    : letters.flatMap((a) =>
        permutations(letters.filter((t) => t !== a)).map((rest) => [
          a,
          ...rest,
        ]),
      );
function layouts(order) {
  return Array.from({ length: 1 << (order.length - 1) }, (_, m) => {
    const groups = [[order[0]]];
    for (let i = 1; i < order.length; i++) {
      if (m & (1 << (i - 1))) groups.push([]);
      groups.at(-1).push(order[i]);
    }
    return groups;
  });
}
const signature = (b) => b.slice().sort().join("");
const targets = permutations(ids).flatMap(layouts);
let cases = 0;
for (const batches of layouts(ids)) {
  const map = new Map(batches.flatMap((b) => b.map((id) => [id, b])));
  const dates = new Map(
    batches.map(([id], i) => [id, i % 2 ? "" : "2027-01-0" + (i + 1)]),
  );
  const values = new Map(batches.map((b) => [signature(b), dates.get(b[0])]));
  for (const next of targets)
    for (const placed of [undefined, ...dates.keys()]) {
      const result = carryBatchStarts(dates, map, next, placed);
      const expected = new Map();
      for (const batch of next) {
        const key = signature(batch);
        if (!batch.includes(placed) && values.has(key))
          expected.set(batch[0], values.get(key));
      }
      assert.deepEqual(result, expected);
      cases++;
    }
}
console.log({ cases });
