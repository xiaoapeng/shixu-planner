import assert from "node:assert/strict";
import { wireLanes } from "../../src/ui/studio/wireLanes.ts";
// Exhaustively compare every endpoint pair with a direct obstacle scan.
let checks = 0;
for (const width of [310, 777, 1050, 1440]) {
  const cell = width / 21;
  const tracks = Array.from({ length: 51 }, (_, i) => ({
    x: cell * ((i * 7) % 19),
    right: cell * Math.min(21, ((i * 7) % 19) + 1 + (i % 8)),
  }));
  const lane = wireLanes(tracks, width);
  for (const [i, a] of tracks.entries())
    for (const [j, b] of tracks.entries()) {
      if (i === j) continue;
      const x = a.right - 12,
        u = b.x + 12;
      const actual = lane(a, b, x, u);
      const obstacles = tracks.filter(
        (_, k) => k > Math.min(i, j) && k < Math.max(i, j),
      );
      if (!obstacles.length) assert.equal(actual, undefined);
      else {
        const options = [
          x,
          u,
          (x + u) / 2,
          6,
          width - 6,
          ...obstacles.slice(0, 20).flatMap((t) => [t.x - 14, t.right + 14]),
        ].filter((n) => n >= 4 && n <= width - 4);
        const cost = (n) =>
          Math.abs(n - x) +
          Math.abs(n - u) +
          Math.abs(n - (x + u) / 2) * 0.1 +
          obstacles.filter((t) => n > t.x - 11 && n < t.right + 11).length *
            width *
            3;
        assert.ok(options.includes(actual));
        assert.equal(cost(actual), Math.min(...options.map(cost)));
      }
      checks++;
    }
}
console.log(checks, "组连线绕行与逐行检查一致");
