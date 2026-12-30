import { memo, useMemo } from "react";
import { studioWires, wireKey, wireMarkerScale, type Box } from "./studioWires";
import type { Studio } from "./draft";

export type { Box } from "./studioWires";
type Point = { x: number; y: number };
export type LineDrag = { id: string; target: string; point: Point };
function curve(x: number, y: number, u: number, v: number) {
  const dx = u - x,
    dy = v - y;
  if (Math.abs(dx) < Math.abs(dy) * 1.9)
    return "C" + [x, y + dy * 0.58, u, v - dy * 0.58, u, v].join(" ");
  const r = Math.sign(dx) * Math.min(21, Math.abs(dx) / 2),
    m = (y + v) / 2;
  return (
    "C" +
    [x, y + dy * 0.4, x + r * 0.3, m, x + r, m].join(" ") +
    " H" +
    (u - r) +
    " C" +
    [u - r * 0.3, m, u, v - dy * 0.4, u, v].join(" ")
  );
}
// Endpoints are anchored to actual task edges, never to a clipped date.
function route(
  from: number,
  to: number,
  x: number,
  u: number,
  lane: number | undefined,
) {
  const dir = to > from ? 1 : -1,
    y = from + dir * 13,
    t = to - dir * 15,
    v = t - dir * 6;
  let d = "M" + x + " " + y;
  if (lane === undefined) d += curve(x, y, u, v);
  else {
    const enter = y + dir * 29,
      exit = v - dir * 25;
    d += curve(x, y, lane, enter) + " V" + exit + curve(lane, exit, u, v);
  }
  return { d, t, dir, y };
}
// Most arrows remain unchanged while dragging a single batch. Use scalar
// coordinates so a new preview model need not redraw every SVG path.
const Wire = memo(function Wire({
  pair,
  className,
  title,
  x,
  u,
  from,
  to,
  lane,
  scale,
}: {
  pair: string;
  className: string;
  title: string;
  x: number;
  u: number;
  from: number;
  to: number;
  lane?: number;
  scale: number;
}) {
  const { d, t, dir, y } = route(from, to, x, u, lane);
  return (
    <g data-studio-edge="" className={className}>
      <path d={d} className="outline" />
      <path d={d} className="wire" />
      <circle cx={x} cy={y} r={3 * scale} fill="currentColor" />
      <path
        d="M0 0L-4 -8L0 -6L4 -8Z"
        fill="currentColor"
        transform={`translate(${u} ${t}) scale(${scale} ${dir})`}
      />
      <path d={d} className="hit" data-studio-pair={pair}>
        <title>{title}</title>
      </path>
    </g>
  );
});
export const StudioLines = memo(function StudioLines({
  ctx,
  boxes,
  days,
  first,
  last,
  position,
  focus,
  link,
  width,
  onlyFocus,
  inspect,
}: {
  ctx: Studio;
  boxes: Map<string, Box>;
  days: string[];
  first: string;
  last: string;
  position: (day: string) => number;
  focus: string;
  link: LineDrag | null;
  width: number;
  onlyFocus: boolean;
  inspect: (pairs: ReadonlySet<string>) => void;
}) {
  const lines = useMemo(
    () =>
      studioWires({
        edges: ctx.edges,
        boxes,
        days,
        first,
        last,
        position,
        width,
        focus,
        onlyFocus,
      }),
    [ctx.edges, boxes, days, first, last, position, width, focus, onlyFocus],
  );
  const scale = wireMarkerScale(width / days.length);
  const source = link && boxes.get(link.id);
  function inspectAt(e: React.MouseEvent<SVGSVGElement>) {
    const svg = e.currentTarget;
    const hit = (e.target as Element).closest<SVGPathElement>(
      "[data-studio-pair]",
    )?.dataset.studioPair;
    if (!hit) return;
    // A folded row or narrow day can put several paths under one tap.
    // Use the actual SVG hit areas and include the browser's touch target
    // even if the tap was adjusted to a nearby path.
    const pairs = new Set([hit]);
    for (const el of svg.ownerDocument.elementsFromPoint(
      e.clientX,
      e.clientY,
    )) {
      const key = el.getAttribute("data-studio-pair");
      if (key && svg.contains(el)) pairs.add(key);
    }
    inspect(pairs);
  }
  return (
    <svg className="studioEdges" aria-hidden="true" onClick={inspectAt}>
      {lines.map((e) => {
        const pair = wireKey(e);
        return (
          <Wire
            key={pair}
            pair={pair}
            className={e.bad ? "danger" : e.lit ? "hot" : ""}
            x={e.x}
            u={e.u}
            from={e.a.y}
            to={e.b.y}
            lane={e.lane}
            scale={scale}
            title={
              ctx.label(e.id, true) +
              (e.release ? " · 开发准出" : "") +
              " → " +
              ctx.label(e.target, true)
            }
          />
        );
      })}
      {source && link && (
        <path
          className="preview"
          d={
            "M" +
            source.right +
            " " +
            source.y +
            " C" +
            [
              source.right + 40,
              source.y,
              link.point.x - 30,
              link.point.y,
              link.point.x,
              link.point.y,
            ].join(" ")
          }
        />
      )}
    </svg>
  );
});
