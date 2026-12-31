import assert from "node:assert/strict";
import {
  priorityShift,
  studioOrderIntent,
} from "../../src/domain/studioOrder.ts";
const keys = [..."abcdefg"];
let checked = 0;
for (let mask = 0; mask < 64; mask++) {
  const blocks = [[keys[0]]];
  for (let i = 1; i < keys.length; i++) {
    if (mask & (1 << (i - 1))) blocks.push([]);
    blocks.at(-1).push(keys[i]);
  }
  const old = {
    order: keys,
    batches: blocks.filter((b) => b.length > 1),
    fixed: [],
  };
  for (const mirror of [false, true])
    for (const reverse of [false, true]) {
      const current = blocks.map((b) =>
        mirror ? b.slice().reverse() : b.slice(),
      );
      if (reverse) current.reverse();
      const order = Object.freeze(current.flat());
      for (const a of keys)
        for (const b of keys) {
          if (a === b) continue;
          for (const legacy of [false, true]) {
            const intent = studioOrderIntent(old, a, b);
            if (legacy) {
              if (!intent.source.length) intent.source = [a];
              if (!intent.destination.length) intent.destination = [b];
            }
            Object.freeze(intent.source);
            Object.freeze(intent.destination);
            Object.freeze(intent);
            const same = current.some(
              (part) => part.includes(a) && part.includes(b),
            );
            const groups = same ? order.map((x) => [x]) : current.slice();
            const source = groups.find((part) => part.includes(a));
            const rest = groups.filter((part) => part !== source);
            const expected = rest.flatMap((part) =>
              !part.includes(b)
                ? part
                : intent.after
                  ? [...part, ...source]
                  : [...source, ...part],
            );
            const out = priorityShift(order, a, b, intent);
            if (expected.join("") === order.join(""))
              assert.equal(out, undefined);
            else {
              assert.deepEqual(out.order, expected);
              assert.deepEqual(out.moving, source);
              assert.equal(out.from, order.indexOf(source[0]));
              assert.equal(out.insert, expected.indexOf(source[0]));
            }
            checked++;
          }
        }
    }
}
console.log({ checked });
