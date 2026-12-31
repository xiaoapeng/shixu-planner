import { memo, useMemo } from "react";
import { dependencyTaskLabel } from "../taskLabels";
import {
  DENSE_PATHS,
  insetWirePort,
  overdrawnWires,
  type studioWires,
  wireDrawing,
  wireKey,
  wireLayer,
  wireMarkerScale,
  type Box,
} from "./studioWires";
import type { Studio } from "./draft";

export type { Box } from "./studioWires";
// Only the transient stroke moves with the pointer. Keep d outside the
// rendered plan so scrolling and previewing never redraw the task list.
export function traceLink(source: Box, x: number, y: number) {
  return (
    "M" +
    source.right +
    " " +
    source.y +
    " C" +
    [source.right + 40, source.y, x - 30, y, x, y].join(" ")
  );
}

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
  hitOnly,
  count,
  className,
  title,
  x: start,
  u: end,
  from,
  to,
  lane,
  scale,
  width,
}: {
  pair: string;
  hitOnly: boolean;
  count: number;
  className: string;
  title: string;
  x: number;
  u: number;
  from: number;
  to: number;
  lane?: number;
  scale: number;
  width: number;
}) {
  const x = insetWirePort(start, width, 4 * scale);
  const u = insetWirePort(end, width, 4 * scale);
  const { d, t, dir, y } = route(from, to, x, u, lane);
  // The transparent stroke is 12 CSS pixels wide even at overview scale.
  const hitX = insetWirePort(start, width, 6);
  const hitU = insetWirePort(end, width, 6);
  const hitLane =
    lane === undefined ? undefined : insetWirePort(lane, width, 6);
  const hit =
    hitX === x && hitU === u && hitLane === lane
      ? d
      : route(from, to, hitX, hitU, hitLane).d;
  return (
    <g
      data-studio-edge={pair}
      data-studio-count={count > 1 ? count : undefined}
      className={className}
    >
      {!hitOnly && (
        <>
          <path d={d} className="outline" />
          <path d={d} className="wire" />
          <circle cx={x} cy={y} r={3 * scale} fill="currentColor" />
          <path
            d="M0 0L-4 -8L0 -6L4 -8Z"
            fill="currentColor"
            transform={`translate(${u} ${t}) scale(${scale} ${dir})`}
          />
        </>
      )}
      <path d={hit} className="hit">
        <title>{title}</title>
      </path>
    </g>
  );
});
// The preview path follows the pointer independently of existing arrows.
const WireLayer = memo(function WireLayer({
  drawing,
  ctx,
  width,
  scale,
}: {
  drawing: ReturnType<typeof wireDrawing>;
  ctx: Studio;
  width: number;
  scale: number;
}) {
  const skipped = overdrawnWires(drawing.paths, scale, width);
  return drawing.paths.map((e) => {
    const pair = wireKey(e);
    const count = 1 + (drawing.covered.get(pair)?.length ?? 0);
    // Lines are painted in four layers. Moving a previously lit wire back to
    // the start of one keyed list makes React detach every sibling after it.
    // Only endpoints that change layer should enter or leave their group.
    const layer = wireLayer(e);
    return (
      <Wire
        key={layer + pair}
        pair={pair}
        hitOnly={skipped.has(e)}
        count={count}
        className={e.bad ? "danger" : e.lit ? "hot" : ""}
        x={e.x}
        u={e.u}
        from={e.a.y}
        to={e.b.y}
        lane={e.lane}
        scale={scale}
        width={width}
        title={
          count > 1
            ? count + " 条依赖共用此线，点击查看"
            : dependencyTaskLabel(ctx.label(e.id, true)) +
              (e.release ? " · 开发准出" : "") +
              " → " +
              dependencyTaskLabel(ctx.label(e.target, true))
        }
      />
    );
  });
});

export const StudioLines = memo(function StudioLines({
  ctx,
  lines,
  folded,
  cell,
  preview,
  width,
  inspect,
}: {
  ctx: Studio;
  lines: ReturnType<typeof studioWires>;
  folded: boolean;
  cell: number;
  preview: React.RefObject<SVGPathElement | null>;
  width: number;
  inspect: (pairs: ReadonlySet<string>) => void;
}) {
  const scale = wireMarkerScale(cell);
  const drawing = useMemo(() => wireDrawing(lines, folded), [lines, folded]);
  function inspectAt(e: React.MouseEvent<SVGSVGElement>) {
    const svg = e.currentTarget;
    const pairAt = (el: Element) =>
      el.closest<SVGGElement>("[data-studio-edge]")?.dataset.studioEdge;
    const hit = pairAt(e.target as Element);
    if (!hit) return;
    // A folded row or narrow day can put several paths under one tap.
    // Use the actual SVG hit areas and include the browser's touch target
    // even if the tap was adjusted to a nearby path.
    const pairs = new Set([hit]);
    for (const el of svg.ownerDocument.elementsFromPoint(
      e.clientX,
      e.clientY,
    )) {
      const key = pairAt(el);
      if (key && svg.contains(el)) pairs.add(key);
    }
    // Each hit can represent its own stack, including a touch-adjusted hit.
    // Relations uses the original edge order when showing these keys.
    for (const key of Array.from(pairs)) {
      const others = drawing.covered.get(key);
      if (others) for (const pair of others) pairs.add(pair);
    }
    inspect(pairs);
  }
  return (
    <>
      <svg
        className="studioPaths"
        data-dense={drawing.paths.length > DENSE_PATHS || undefined}
        onClick={inspectAt}
      >
        <WireLayer drawing={drawing} ctx={ctx} width={width} scale={scale} />
      </svg>
      <svg className="studioTrace">
        <path className="preview" ref={preview} />
      </svg>
    </>
  );
});
