import { wireLanes } from "./wireLanes.ts";
import type { Studio } from "./draft.ts";

export const wireKey = ({ id, target }: { id: string; target: string }) =>
  JSON.stringify([id, target]);

export const wireLayer = (edge: { bad: boolean; lit: boolean }) =>
  Number(edge.lit) + 2 * Number(edge.bad);

export const DENSE_PATHS = 400;

// Thousands of folded tasks can share the same start and converge within
// a fraction of one pixel. Omit only interior ink covered by its neighbours.
// Hit paths, titles, stacking order and the actual dates remain independent.
export function overdrawnWires(
  paths: ReturnType<typeof studioWires>,
  scale: number,
  width: number,
) {
  type Line = (typeof paths)[number];
  const skipped = new Set<Line>();
  if (paths.length <= DENSE_PATHS) return skipped;
  const gap = scale / 8;
  function adjacent(a: Line, b: Line) {
    return (
      a.a === b.a &&
      a.b === b.b &&
      a.lane === undefined &&
      b.lane === undefined &&
      a.x === b.x &&
      a.from === b.from &&
      a.to === b.to &&
      wireLayer(a) === wireLayer(b) &&
      a.u < b.u &&
      b.u - a.u <= gap
    );
  }
  let last = paths[0];
  for (let i = 1; i + 1 < paths.length; i++) {
    const line = paths[i];
    // Stay on the short, direct curve. Near either outer edge the painted
    // markers and their wider hit strokes can have different centres.
    if (
      line.x >= 6 &&
      line.x <= width - 6 &&
      line.u >= 6 &&
      line.u <= width - 6 &&
      Math.abs(line.u - line.x) < 34 &&
      adjacent(last, line) &&
      adjacent(line, paths[i + 1])
    ) {
      skipped.add(line);
    } else last = line;
  }
  return skipped;
}

// A hidden date can route thousands of edges between the same two folded
// rows along one path. Keep the topmost stroke in its original paint order.
// The model and the deadline layout still use the complete edge list.
export function wireDrawing(
  lines: ReturnType<typeof studioWires>,
  folded: boolean,
) {
  const covered = new Map<string, string[]>();
  if (!folded || lines.length <= 40) return { paths: lines, covered };
  const top = new Map<string, (typeof lines)[number]>();
  for (let i = lines.length - 1; i >= 0; i--) {
    const edge = lines[i];
    // Use exact coordinates. Subpixel slots on the same day and distinct
    // highlighting layers must remain separate even at overview scale.
    const route = [
      wireLayer(edge),
      edge.a.y,
      edge.b.y,
      edge.x,
      edge.u,
      edge.lane,
    ].join(":");
    const front = top.get(route);
    if (!front) {
      top.set(route, edge);
      continue;
    }
    const key = wireKey(front);
    const others = covered.get(key);
    if (others) others.push(wireKey(edge));
    else covered.set(key, [wireKey(edge)]);
  }
  const paths = covered.size ? Array.from(top.values()).reverse() : lines;
  return { paths, covered };
}

export type Box = {
  x: number;
  right: number;
  y: number;
  start: boolean;
  end: boolean;
  outside?: boolean;
};

export type RowPorts = { top: number[]; bottom: number[] };

// Folded tasks share a box. Use the same visible, filtered endpoints as
// the SVG so a hidden dependency never displaces a deadline label.
export function deadlinePorts(
  lines: ReturnType<typeof studioWires>,
  boxes: Map<string, Box>,
  deadlineRows: string[],
) {
  const ports = new Map<Box, RowPorts>();
  if (!deadlineRows.length || !lines.length) return ports;
  for (const id of deadlineRows) {
    const box = boxes.get(id);
    if (box && !ports.has(box)) ports.set(box, { top: [], bottom: [] });
  }
  for (const { a, b, x, u } of lines) {
    const down = a.y < b.y;
    ports.get(a)?.[down ? "bottom" : "top"].push(x);
    ports.get(b)?.[down ? "top" : "bottom"].push(u);
  }
  return ports;
}

// Keep the original markers while they fit. At smaller scales the widest
// arrowhead (4 px per side) must fit the outermost slot's inset.
export const wireMarkerScale = (cell: number) => Math.min(1, cell / 17);

// Keep the calendar anchors in studioWires unchanged. Only the rendered
// marker and its larger transparent hit area need room at the SVG edges.
export function insetWirePort(x: number, width: number, radius: number) {
  const pad = Math.min(width / 2, radius);
  return Math.max(pad, Math.min(width - pad, x));
}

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
  return lines.sort((a, b) => wireLayer(a) - wireLayer(b));
}
