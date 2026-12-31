import { useLayoutEffect, useRef, useState } from "react";
import type { groupSchedule } from "../domain/dependencies";

const markerSelector = "[data-rel-row],[data-rel-phase]";

// Keep the overlay outside the draggable rows. Only show links touching
// the hovered/focused node; no extra hit targets on the schedule.
export function DependencyLines({
  plan,
  first,
  last,
  visibleDay,
  x,
  size,
}: {
  plan: ReturnType<typeof groupSchedule>;
  first: string;
  last: string;
  visibleDay: (date: string) => boolean;
  x: (date: string) => number;
  size: number;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const selected = useRef<HTMLElement | null>(null);
  const [lines, set] = useState<
    { path: string; arrow: string; bad: boolean }[]
  >([]);
  useLayoutEffect(() => {
    const matrix = svg.current!.parentElement!;
    const { graph, dates, rows } = plan;
    const panel = matrix.parentElement;
    // Schedule supplies a new x on each render, including folds and filters.
    // Index only after encountering a dependency, and only for this layout.
    let markers: Map<string, HTMLElement> | undefined;
    let active: string | undefined;
    let redraw: (() => void) | undefined;
    const scroll = () => redraw?.();
    const hovered = () =>
      matrix.querySelector<HTMLElement>(`:is(${markerSelector}):hover`);
    const markerOf = (target: EventTarget | null) =>
      target instanceof Element && matrix.contains(target)
        ? target.closest<HTMLElement>(markerSelector)
        : null;
    const focused = () => markerOf(document.activeElement);
    function select(element: HTMLElement | null) {
      selected.current = element;
      const marker = element?.dataset;
      const id = marker?.relRow ?? marker?.relPhase ?? "";
      if (active === id) return;
      active = id;
      redraw = undefined;
      if (!id) {
        set((previous) => (previous.length ? [] : previous));
        return;
      }
      const lineage = graph.lineage(id);
      const links = [
        ...graph.rules(id),
        ...(marker?.relPhase ? (graph.outgoing.get(id) ?? []) : []),
        ...lineage.flatMap((n) => graph.outgoing.get(n.id) ?? []),
      ];
      if (!links.length) {
        set([]);
        return;
      }
      if (!markers) {
        markers = new Map();
        for (const el of matrix.querySelectorAll<HTMLElement>(markerSelector))
          markers.set(el.dataset.relRow ?? el.dataset.relPhase!, el);
      }
      const visible = markers;
      function draw() {
        // Shared endpoints need measuring just once per draw. Phase markers
        // stick to the header, so never carry coordinates across scrolls.
        const centers = new Map<string, number>();
        let origin: number | undefined;
        function point(node: string, start: boolean, release = false) {
          const row = visible.get(node);
          const d = dates.get(node);
          const day = start ? d?.first : release ? d?.release : d?.due;
          // dateWindow maps out-of-range dates to a column boundary.
          if (!row || !day || day < first || day > last) return;
          const event = graph.nodes.get(node)?.task?.mode === "event";
          const px =
            x(day) +
            (visibleDay(day) ? (event ? size / 2 : start ? 0 : size) : 0);
          let y = centers.get(node);
          if (y === undefined) {
            // Expanded groups place the range along the top bracket.
            const bracket = row.querySelector<HTMLElement>(".bracket");
            const bounds =
              bracket?.getClientRects()[0] ?? row.getBoundingClientRect();
            origin ??= svg.current!.getBoundingClientRect().top;
            y = bounds.top - origin + bounds.height / 2;
            centers.set(node, y);
          }
          return { x: px, y };
        }
        set(
          links.flatMap((r) => {
            const target = lineage.some((n) => n.id === r.target.id)
              ? id
              : r.target.id;
            const a = point(
                r.source.id,
                r.type[0] === "S",
                r.gate === "release",
              ),
              b = point(target, r.type[1] === "S");
            if (!a || !b) return [];
            const direction = r.type[1] === "S" ? 1 : -1;
            const end = b.x - direction * 10;
            const start = a.x + (r.type[0] === "S" ? -10 : 10);
            const turn = a.y + Math.sign(b.y - a.y) * 23;
            const path =
              "M" +
              a.x +
              " " +
              a.y +
              "H" +
              start +
              "V" +
              turn +
              "H" +
              end +
              "V" +
              b.y +
              "H" +
              b.x;
            const arrow =
              "M" +
              (b.x - 6 * direction) +
              " " +
              (b.y - 4) +
              "L" +
              b.x +
              " " +
              b.y +
              "l" +
              -6 * direction +
              " 4";
            const bad = graph.nodes
              .get(target)!
              .leaves.some((t) =>
                rows.get(t.id)?.violations.some((v) => v.rule === r),
              );
            return [{ path, arrow, bad }];
          }),
        );
      }
      // Phase markers stick to the header while feature rows scroll with the SVG.
      if (links.some((r) => r.source.phase)) redraw = draw;
      draw();
    }
    // Layout changes need not fire pointer/focus events. Preserve the most
    // recently used row if focus and the stationary pointer are on different rows.
    const over = (e: MouseEvent) => {
      // Reflow can dispatch mouseover on the text now under a stationary
      // pointer. Let real mouse motion take over from keyboard focus.
      const keyboard = focused();
      if (e.type === "mouseover" && keyboard && selected.current === keyboard)
        return;
      select(markerOf(e.target) ?? keyboard);
    };
    const focus = (e: Event) => select(markerOf(e.target) ?? hovered());
    const leave = () => select(focused());
    const blur = (e: FocusEvent) => {
      // Focus moving between rows is followed by focusin. Do not draw the
      // stationary mouse's row in between or scan the whole matrix for it.
      if (!markerOf(e.relatedTarget)) select(hovered());
    };
    const keyboard = focused();
    select(
      keyboard && keyboard === selected.current
        ? keyboard
        : (hovered() ?? keyboard),
    );
    panel?.addEventListener("scroll", scroll);
    matrix.addEventListener("mouseover", over);
    matrix.addEventListener("mousemove", over);
    matrix.addEventListener("focusin", focus);
    matrix.addEventListener("mouseleave", leave);
    matrix.addEventListener("focusout", blur);
    return () => {
      panel?.removeEventListener("scroll", scroll);
      matrix.removeEventListener("mouseover", over);
      matrix.removeEventListener("mousemove", over);
      matrix.removeEventListener("focusin", focus);
      matrix.removeEventListener("mouseleave", leave);
      matrix.removeEventListener("focusout", blur);
    };
  }, [plan, first, last, x, size, visibleDay]);
  return (
    <svg
      ref={svg}
      aria-hidden="true"
      className="dependencyLines"
      fill="none"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {lines.map(({ path, arrow, bad }, i) => (
        <g key={i}>
          <path d={path} stroke="white" strokeWidth="4" />
          <path
            d={path + arrow}
            stroke={bad ? "#bd392a" : "#3267ce"}
            strokeWidth="1.8"
          />
        </g>
      ))}
    </svg>
  );
}
