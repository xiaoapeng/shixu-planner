import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { add, bounds, diff, md, type Calendar } from "../../domain/plan";
import { monthSpan, zoomColumn } from "../../domain/timeline";
import { useAxisGestures, ZoomButtons } from "../Timeline";
import type { Studio } from "./draft";
import {
  centred,
  studioColumnCount,
  studioPreset,
  studioScales,
  studioWindow,
  type StudioScale,
  type StudioSpan,
} from "./studioWindow";

type Frame = { span: StudioSpan; scrollable?: boolean; scale?: StudioScale };
const clamp = (value: number) => Math.min(1, Math.max(0, value));

// Hit testing at fractional edges can differ from the DOMRect by a pixel.
// Use the same date button for clicks, dragged placements and zoom gestures.
export function hitStudioDay(ruler: HTMLElement, clientX: number) {
  const rect = ruler.getBoundingClientRect();
  const hit = document
    .elementFromPoint(clientX, rect.top + rect.height / 2)
    ?.closest<HTMLElement>("[data-studio-day]");
  if (hit && ruler.contains(hit)) return hit.dataset.studioDay;
}

// Keep camera state outside the draft. In particular the first date on the
// screen is never used as a new assignment request when panning or zooming.
export function useStudioAxis(
  view: Studio,
  month: string,
  rest: boolean,
  focus: string,
  ready: boolean,
  drag: React.RefObject<null | (() => void)>,
) {
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1150, left: 360 });
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const label = el.querySelector<HTMLElement>(".studioLabelHead")!;
    const resize = () => {
      const width = el.clientWidth,
        left = label.offsetWidth;
      setSize((prev) =>
        prev.width === width && prev.left === left ? prev : { width, left },
      );
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    observer.observe(label);
    return () => observer.disconnect();
  }, [ready]);
  const [frame, show] = useState<Frame | null>(null);
  // The preview changes project bounds while a pointer is held. Use the
  // original projection throughout the drag, including its final hit test.
  const [held, hold] = useState<StudioSpan | null>(null);
  const fit = useMemo(() => {
    if (held) return held;
    const { start, end } = bounds(view.project, view.model);
    return { first: start, count: diff(end, start) + 1 };
  }, [held, view.project, view.model]);
  const span: StudioSpan =
    frame?.scale === "全局"
      ? { ...fit, natural: frame.span.natural }
      : (frame?.span ?? monthSpan(month + "-01"));
  const { first, count } = span;
  const natural = span.natural;
  const calendar: Calendar | null = rest ? null : view.data.calendar;
  const win = useMemo(
    () => studioWindow({ first, count, natural }, calendar),
    [first, count, natural, calendar],
  );
  const days = win.dates;
  const plot = Math.max(1, size.width - size.left);
  // The familiar month opens at a readable scale, with horizontal overflow
  // on small screens. Explicit zoom windows fit the available plot width.
  const scrollable = !frame || frame.scale === "日" || frame.scrollable;
  const cell = Math.max(scrollable ? 34 : 0, plot / days.length);
  const width = cell * days.length;
  const columns = Math.min(
    days.length,
    Math.max(3, Math.floor(plot / cell + 1e-7)),
  );
  const overview = cell < 30;
  const limit = useMemo(
    () => studioColumnCount(fit, win.closed || natural ? null : calendar),
    [fit, win.closed, natural, calendar],
  );
  function anchor() {
    const day = view.model.items.get(focus)?.start;
    const offset = viewport.current?.scrollLeft ?? 0;
    const centre =
      days[Math.min(days.length - 1, Math.floor((offset + plot / 2) / cell))];
    return day && ((day >= first && day <= win.last) || !frame) ? day : centre;
  }
  const restoreScroll = useRef<
    number | { day: string; focusDay: boolean } | null
  >(null);
  useLayoutEffect(() => {
    const pending = restoreScroll.current;
    const el = viewport.current;
    if (pending === null || !el) return;
    restoreScroll.current = null;
    if (typeof pending === "number") {
      el.scrollLeft = pending;
      return;
    }
    // The last week of 2099 cannot extend beyond the calendar. A narrow
    // viewport may need to scroll after the new columns have been laid out.
    const index = win.position(pending.day);
    if ((index + 1) * cell > plot)
      el.scrollLeft = (index + 0.5) * cell - plot / 2;
    if (pending.focusDay) {
      el.querySelectorAll<HTMLElement>("[data-studio-day]")[index]?.focus({
        preventScroll: true,
      });
    }
  });
  function change(next: Frame | null, revealDay?: string) {
    if (drag.current) return;
    // An interval button disappears when daily cells replace the overview.
    // Leave focus on persistent controls such as bars and toolbar buttons.
    restoreScroll.current = revealDay
      ? {
          day: revealDay,
          focusDay: !!document.activeElement?.matches(
            "[data-studio-balance],[data-studio-zoom]",
          ),
        }
      : null;
    if (viewport.current) viewport.current.scrollLeft = 0;
    show(next);
  }
  function preset(scale: StudioScale, target = anchor()) {
    change(
      { scale, span: studioPreset(scale, target, fit, calendar) },
      scale === "日" ? target : undefined,
    );
  }
  function pan(steps: number) {
    if (drag.current || frame?.scale === "全局") return;
    if (!steps) {
      show(frame);
      return;
    }
    const next = win.pan(steps);
    show(
      next.first === first && next.count === count
        ? frame
        : { span: next, scale: frame?.scale, scrollable },
    );
  }
  // Gesture coordinates are relative to the full ruler. For a horizontally
  // scrolled month use the visible slice, including its offset at touch-down.
  type Pivot = { x: number; day: string };
  const pinch = useRef<{ offset: number; pivot?: Pivot } | null>(null);
  const zoomAnchor = useRef<Pivot | undefined>(undefined);
  const pivotAt = React.useCallback(
    (x?: number) => {
      if (overview || x === undefined) return;
      const ruler = viewport.current?.querySelector<HTMLElement>(".studioDays");
      const day = ruler && hitStudioDay(ruler, x);
      if (day) return { x, day };
    },
    [overview],
  );
  useLayoutEffect(() => {
    const target = zoomAnchor.current;
    if (!target) return;
    zoomAnchor.current = undefined;
    if (overview || target.day < first || target.day > win.last) return;
    const hit = pivotAt(target.x)?.day;
    if (!hit || hit === target.day) return;
    // Correct only a rounding mismatch, before paint. Never shift a fit
    // view or change the zoom range to chase an offscreen target.
    const delta = win.position(target.day) - win.position(hit);
    if (Math.abs(delta) === 1) show({ span: win.pan(delta) });
  }, [overview, first, win, pivotAt]);
  function zoom(
    dir: number,
    ratio: number,
    magnification?: number,
    pivotX?: number,
  ) {
    if (drag.current) return;
    const scroll = viewport.current?.scrollLeft ?? 0;
    // Every pinch frame is relative to the same two contacts. Sampling the
    // date again after a partial zoom would carry a rounded edge forward.
    const gestureStart =
      magnification === undefined
        ? undefined
        : (pinch.current ??= { offset: scroll, pivot: pivotAt(pivotX) });
    const original = gestureStart?.offset ?? scroll;
    zoomAnchor.current = undefined;
    let window = win;
    if (columns < days.length) {
      // The initial offset may include a fraction of a cell. Keep the
      // actual day under the pointer, not the nearest rounded scroll step.
      const pointer = ratio * width;
      const visible = clamp((pointer - original) / plot);
      const offset = Math.max(
        0,
        Math.min(
          days.length - columns,
          zoomColumn(days.length, ratio) - zoomColumn(columns, visible),
        ),
      );
      const begin = days[offset];
      window = studioWindow(
        {
          first: begin,
          count: diff(days[offset + columns - 1], begin) + 1,
          natural,
        },
        calendar,
      );
      ratio = visible;
    }
    const next = window.zoom(dir, ratio, fit.count, fit, magnification);
    if (
      next.first === window.first &&
      next.count === diff(window.last, window.first) + 1
    ) {
      if (magnification !== undefined) {
        show(frame);
        if (viewport.current) viewport.current.scrollLeft = original;
        restoreScroll.current = original;
      }
      return;
    }
    const global = next.count === fit.count && next.first === fit.first;
    if (!global)
      zoomAnchor.current = gestureStart ? gestureStart.pivot : pivotAt(pivotX);
    change({ span: next, scale: global ? "全局" : undefined });
  }
  const gesture = useAxisGestures(viewport, days.length, pan, zoom, !ready);
  function touch(...args: Parameters<typeof gesture.touch>) {
    if (args[0].isPrimary) pinch.current = null;
    gesture.touch(...args);
  }
  function step(dir: number) {
    zoom(dir, clamp(((viewport.current?.scrollLeft ?? 0) + plot / 2) / width));
  }
  function keys(e: React.KeyboardEvent) {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey)
      return;
    const move = e.shiftKey ? 7 : 1;
    switch (e.key) {
      case "ArrowLeft":
        pan(-move);
        break;
      case "ArrowRight":
        pan(move);
        break;
      case "=":
      case "+":
        step(1);
        break;
      case "-":
        step(-1);
        break;
      default:
        return;
    }
    e.preventDefault();
  }
  function reveal(d: string) {
    if (!frame) return;
    if (d < first || d > win.last)
      change({
        span: centred(d, count),
        scale: frame.scale === "全局" ? undefined : frame.scale,
      });
  }
  const end = win.last;
  const rangeText =
    first.slice(0, 4) === end.slice(0, 4)
      ? first.slice(0, 4) + "年 " + md(first) + " – " + md(end)
      : first + " – " + end;
  return {
    viewport,
    size,
    win,
    cell,
    width,
    overview,
    frame,
    columns,
    limit,
    rangeText,
    holdFit: () => {
      if (frame?.scale === "全局") hold(fit);
    },
    releaseFit: () => hold(null),
    month: frame ? add(first, Math.floor(count / 2)).slice(0, 7) : month,
    grab: gesture.grab,
    touch,
    keys,
    preset,
    step,
    reveal,
    reset: () => change(null),
    natural,
    hideRest: () => {
      if (frame && natural) show({ ...frame, span: { first, count } });
    },
    drill: (d: string) => preset("日", d),
  };
}
export type StudioAxis = ReturnType<typeof useStudioAxis>;
const titles = {
  日: "按日查看选中任务附近一周",
  周: "查看连续五周",
  月: "查看连续三个月",
  全局: "显示整个项目及周期外任务和里程碑",
};
export function StudioZoom({ axis }: { axis: StudioAxis }) {
  return (
    <div className="studioZoom studioFlex">
      <div className="segments" role="group" aria-label="时间范围">
        {studioScales.map((value) => (
          <button
            key={value}
            title={titles[value]}
            aria-pressed={axis.frame?.scale === value}
            className={axis.frame?.scale === value ? "on" : ""}
            onClick={() => axis.preset(value)}
          >
            {value}
          </button>
        ))}
      </div>
      <ZoomButtons zoom={axis.step} count={axis.columns} limit={axis.limit} />
    </div>
  );
}
