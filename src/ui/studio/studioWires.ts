import { wireLanes } from "./wireLanes.ts";
import type { Studio } from "./draft.ts";

export const wireKey = ({ id, target }: { id: string; target: string }) =>
  JSON.stringify([id, target]);

export type Box = {
  x: number;
  right: number;
  y: number;
  start: boolean;
  end: boolean;
  outside?: boolean;
};

// Keep the original markers while they fit. At smaller scales the widest
// arrowhead (4 px per side) must fit the outermost slot's inset.
export const wireMarkerScale = (cell: number) => Math.min(1, cell / 17);

export function studioWires({
  edges,
  boxes,
  days,
  first,
  last,
  position,
  width,
  focus,
  onlyFocus,
}: {
  edges: Studio["edges"];
  boxes: Map<string, Box>;
  days: string[];
  first: string;
  last: string;
  position: (day: string) => number;
  width: number;
  focus: string;
  onlyFocus: boolean;
}) {
  if (!edges.length || !days.length) return [];
  // Folded members share a row. Its external dependencies are all relevant.
  const focusedBox = boxes.get(focus);
  const cell = width / days.length;
  const scale = Math.min(1, cell / 34);
  const inset = 12 * scale,
    margin = 8 * scale;
  // A zoomed-out view can span decades. Look up only the dates used by
  // the displayed edges, including gaps where rest days were filtered out.
  const columns = new Map<string, number>();
  function port(box: Box, date: string, finish: boolean) {
    if (!date && box.outside) return;
    if (!date) return finish ? box.right - 8 : box.x + 8;
    if (date < first || date > last) return;
    let i = columns.get(date);
    if (i === undefined) {
      i = position(date);
      columns.set(date, i);
    }
    // Hidden days use the boundary, not the neighbouring working day.
    if (days[i] !== date) return i * cell;
    return i * cell + (finish ? cell - inset : inset);
  }
  const ports = new Map<string, number>();
  const incoming = edges.flatMap((e) => {
    const a = boxes.get(e.id),
      b = boxes.get(e.target);
    if (!a || !b || a === b) return [];
    const lit = a === focusedBox || b === focusedBox;
    if (onlyFocus && !lit) return [];
    const x = port(a, e.from, e.type[0] === "F");
    const destination = port(b, e.to, e.type[1] === "F");
    if (x === undefined || destination === undefined) return [];
    const key = b.y + ":" + e.to;
    const slot = ports.get(key) ?? 0;
    ports.set(key, slot + 1);
    return [{ e, a, b, lit, x, destination, key, slot }];
  });
  if (!incoming.length) return [];
  const lane = wireLanes(Array.from(new Set(boxes.values())), width);
  const lines = incoming.map(({ e, a, b, lit, x, destination, key, slot }) => {
    const count = ports.get(key)!;
    // Spread converging arrows inside their shared day, even on a folded row.
    const i = columns.get(e.to);
    const u =
      count === 1 || i === undefined || days[i] !== e.to
        ? destination
        : i * cell + margin + ((cell - 2 * margin) * slot) / (count - 1);
    return { ...e, x, u, a, b, lane: lane(a, b, x, u), lit };
  });
  return lines.sort(
    (a, b) =>
      Number(a.lit) + 2 * Number(a.bad) - Number(b.lit) - 2 * Number(b.bad),
  );
}
