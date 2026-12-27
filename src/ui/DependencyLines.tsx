import { useLayoutEffect, useRef, useState } from "react";
import type { groupSchedule } from "../domain/dependencies";

// Keep the overlay outside the draggable rows. Only show links touching
// the hovered/focused node; no extra hit targets on the schedule.
export function DependencyLines({
  plan,
  visibleDay,
  x,
  size,
}: {
  plan: ReturnType<typeof groupSchedule>;
  visibleDay: (date: string) => boolean;
  x: (date: string) => number;
  size: number;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [lines, set] = useState<
    { path: string; arrow: string; bad: boolean }[]
  >([]);
  useLayoutEffect(() => {
    const matrix = svg.current!.parentElement!;
    const { graph, dates, rows } = plan;
    let active = "";
    function show(e: Event) {
      const id =
        e.target instanceof Element
          ? (e.target.closest<HTMLElement>("[data-rel-row]")?.dataset.relRow ??
            "")
          : "";
      if (active === id) return;
      active = id;
      const links = [
        ...graph.rules(id),
        ...graph.lineage(id).flatMap((n) => graph.outgoing.get(n.id) ?? []),
      ];
      if (!links.length) {
        set([]);
        return;
      }
      const visible = new Map(
        Array.from(
          matrix.querySelectorAll<HTMLElement>("[data-rel-row]"),
          (el) => [el.dataset.relRow!, el],
        ),
      );
      function point(node: string, start: boolean, release = false) {
        const row = visible.get(node);
        const d = dates.get(node);
        const day = start ? d?.first : release ? d?.release : d?.due;
        if (!row || !day) return;
        const event = graph.nodes.get(node)?.task?.mode === "event";
        const px =
          x(day) +
          (visibleDay(day) ? (event ? size / 2 : start ? 0 : size) : 0);
        if (px < 0 || px > svg.current!.clientWidth) return;
        return { x: px, y: row.offsetTop + row.offsetHeight / 2 };
      }
      set(
        links.flatMap((r) => {
          const target = graph.lineage(id).some((n) => n.id === r.target.id)
            ? id
            : r.target.id;
          const a = point(r.source.id, r.type[0] === "S", r.gate === "release"),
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
    function hide() {
      active = "";
      set([]);
    }
    matrix.addEventListener("mouseover", show);
    matrix.addEventListener("focusin", show);
    matrix.addEventListener("mouseleave", hide);
    matrix.addEventListener("focusout", hide);
    return () => {
      matrix.removeEventListener("mouseover", show);
      matrix.removeEventListener("focusin", show);
      matrix.removeEventListener("mouseleave", hide);
      matrix.removeEventListener("focusout", hide);
    };
  }, [plan, x, size, visibleDay]);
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
