import assert from "node:assert/strict";
import {
  studioChanges,
  changedBatchPeers,
} from "../../src/domain/versionTree.ts";
const order = [..."abcde"];
function* groups(pending, previous = []) {
  if (!pending.length) {
    yield previous;
    return;
  }
  yield* groups(pending.slice(1), previous);
  for (let i = 1; i <= pending.length; i++)
    yield* groups(pending.slice(i), [...previous, pending.slice(0, i)]);
}
const input = (order, batches) => ({
  projects: [{ id: "p", studio: { order, batches, fixed: [] } }],
});
const all = (order) => [...groups(order)].map((g) => input(order, g));
let pairs = 0,
  rows = 0;
const first = all(order);
const mixed = process.env.STUDIO_PEER_IDS === "1";
for (const secondOrder of mixed
  ? [[..."bdfec"], [..."efdc"], [..."bafge"], [..."bcdeaf"]]
  : [order, order.slice().reverse(), [..."bdaec"]]) {
  const common = order.filter((id) => secondOrder.includes(id));
  const next = secondOrder.filter((id) => order.includes(id));
  const second = all(secondOrder);
  for (const left of first)
    for (const right of second) {
      pairs++;
      const changes = studioChanges(left, right);
      assert.ok([...changes.keys()].every((id) => common.includes(id)));
      for (const id of common) {
        const rank = common.indexOf(id) + 1,
          newRank = next.indexOf(id) + 1;
        assert.deepEqual(
          changes.get(id)?.priority,
          rank === newRank ? undefined : [rank, newRank],
        );
        const group = (data) =>
          data.projects[0].studio.batches.find((g) => g.length > 1 && g.includes(id));
        const original = group(left),
          latest = group(right);
        const different =
          JSON.stringify(original?.slice().sort()) !==
          JSON.stringify(latest?.slice().sort());
        const batch = changes.get(id)?.batch;
        assert.equal(!!batch, different);
        if (!batch) continue;
        rows++;
        const [from, to] = batch;
        for (const [a, b, x, y] of [
          [original, latest, from, to],
          [latest, original, to, from],
        ]) {
          const expected = (a ?? []).filter(
            (peer) => peer !== id && !b?.includes(peer),
          );
          for (const limit of [1, 4, 2, Infinity, 3, 1]) {
            const actual = changedBatchPeers(id, x, y, limit);
            assert.deepEqual(actual, expected.slice(0, limit));
            actual.push("not retained");
          }
        }
      }
    }
}
console.log({ pairs, rows });
