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
      const links = [
        ...graph.rules(id),
        ...(marker?.relPhase ? (graph.outgoing.get(id) ?? []) : []),
        ...graph.lineage(id).flatMap((n) => graph.outgoing.get(n.id) ?? []),
      ];
      if (!links.length) {
        set([]);
        return;
      }
      const visible = new Map(
        Array.from(
          matrix.querySelectorAll<HTMLElement>(markerSelector),
          (el) => [el.dataset.relRow ?? el.dataset.relPhase!, el],
        ),
      );
      function point(node: string, start: boolean, release = false) {
        const row = visible.get(node);
        const d = dates.get(node);
        const day = start ? d?.first : release ? d?.release : d?.due;
        // dateWindow maps out-of-range dates to a column boundary. Check
        // the actual dates before calculating the start or finish offset.
        if (!row || !day || day < first || day > last) return;
        const event = graph.nodes.get(node)?.task?.mode === "event";
        const px =
          x(day) +
          (visibleDay(day) ? (event ? size / 2 : start ? 0 : size) : 0);
        // Expanded groups span several tasks. Their date range runs along
        // the top edge, not through the middle task.
        const bracket = row.querySelector<HTMLElement>(".bracket");
        const bounds =
          bracket?.getClientRects()[0] ?? row.getBoundingClientRect();
        return {
          x: px,
          y:
            bounds.top -
            svg.current!.getBoundingClientRect().top +
            bounds.height / 2,
        };
      }
      function draw() {
        set(
          links.flatMap((r) => {
            const target = graph.lineage(id).some((n) => n.id === r.target.id)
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
    const blur = () => select(hovered());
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
