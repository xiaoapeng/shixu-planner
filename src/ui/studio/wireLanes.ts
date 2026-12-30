type Bounds = { x: number; right: number };
const padding = 11;
const maxPrefixes = 128;
const counterType = (n: number) => (n > 65535 ? Uint32Array : Uint16Array);

function scan(tracks: Bounds[], x: number, first: number, end: number) {
  let n = 0;
  for (let i = first; i < end; i++) {
    if (x > tracks[i].x - padding && x < tracks[i].right + padding) n++;
  }
  return n;
}

// A long zoom window can expose thousands of different endpoint dates.
// Once full per-column prefixes no longer fit, sweep across the two sides
// of each obstacle. Store cumulative counts for at most 64 blocks of rows
// per side, keeping the index linear in the number of tracks.
function blockCrossings(tracks: Bounds[]) {
  const size = Math.ceil(tracks.length / (maxPrefixes / 2));
  const blocks = Math.ceil(tracks.length / size);
  const sides = tracks
    .flatMap(({ x, right }, i) => [
      { x: x - padding, block: Math.floor(i / size), delta: 1 },
      { x: right + padding, block: Math.floor(i / size), delta: -1 },
    ])
    .sort((a, b) => a.x - b.x || a.delta - b.delta);
  const Counts = counterType(tracks.length);
  const sums = new Counts((blocks + 1) * (sides.length + 1));
  const active = new Counts(blocks);
  for (let i = 0; i < sides.length; i++) {
    const { block, delta } = sides[i];
    active[block] += delta;
    const offset = (i + 1) * (blocks + 1);
    for (let j = 0; j < blocks; j++)
      sums[offset + j + 1] = sums[offset + j] + active[j];
  }
  return (x: number, first: number, end: number) => {
    const a = Math.ceil(first / size),
      b = Math.floor(end / size);
    if (a >= b) return scan(tracks, x, first, end);
    let lo = 0,
      hi = sides.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const side = sides[mid];
      // Touching an edge is allowed: remove ends before adding starts.
      if (side.x < x || (side.x === x && side.delta < 0)) lo = mid + 1;
      else hi = mid;
    }
    const offset = lo * (blocks + 1);
    return (
      sums[offset + b] -
      sums[offset + a] +
      scan(tracks, x, first, a * size) +
      scan(tracks, x, b * size, end)
    );
  };
}

// One entry per visible track, ordered top to bottom, including offscreen rows.
// Multiple members of a folded batch share the same track.
export function wireLanes<T extends Bounds>(tracks: T[], width: number) {
  const index = new Map(tracks.map((box, i) => [box, i]));
  const Counts = counterType(tracks.length);
  const counts = new Map<number, Uint16Array | Uint32Array>();
  let grouped: ReturnType<typeof blockCrossings> | undefined;
  function crossings(x: number, first: number, end: number) {
    if (grouped) return grouped(x, first, end);
    let prefix = counts.get(x);
    if (!prefix) {
      if (end - first <= 16) return scan(tracks, x, first, end);
      if (counts.size >= maxPrefixes) {
        counts.clear();
        grouped = blockCrossings(tracks);
        return grouped(x, first, end);
      }
      prefix = new Counts(tracks.length + 1);
      for (let i = 0; i < tracks.length; i++) {
        const box = tracks[i];
        prefix[i + 1] =
          prefix[i] + Number(x > box.x - padding && x < box.right + padding);
      }
      counts.set(x, prefix);
    }
    return prefix[end] - prefix[first];
  }
  return (a: T, b: T, x: number, u: number) => {
    const i = index.get(a)!,
      j = index.get(b)!;
    const first = Math.min(i, j) + 1,
      end = Math.max(i, j);
    if (first >= end) return;
    const options = new Set([x, u, (x + u) / 2, 6, width - 6]);
    for (let k = first; k < Math.min(first + 20, end); k++) {
      options.add(tracks[k].x - 14);
      options.add(tracks[k].right + 14);
    }
    let lane = x,
      cost = Infinity;
    for (const n of options) {
      if (n < 4 || n > width - 4) continue;
      const price =
        Math.abs(n - x) +
        Math.abs(n - u) +
        Math.abs(n - (x + u) / 2) * 0.1 +
        crossings(n, first, end) * width * 3;
      if (price < cost) {
        cost = price;
        lane = n;
      }
    }
    return lane;
  };
}
