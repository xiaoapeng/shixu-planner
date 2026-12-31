import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { add, bounds, diff, md, type Calendar } from "../../domain/plan";
import { monthSpan, zoomColumn } from "../../domain/timeline";
import { useAxisGestures, ZoomButtons } from "../Timeline";
import { usePlan } from "../common";
import { readZoom, writeZoom } from "../zoomPreferences";
import type { Studio } from "./draft";
import {
  centred,
  includeStudioFit,
  studioAtZoom,
  studioColumnCount,
  studioPreset,
  studioScales,
  studioWindow,
  type StudioScale,
  type StudioSpan,
  type StudioZoomLevel,
} from "./studioWindow";

type Frame = {
  span: StudioSpan;
  scrollable?: boolean;
  scale?: StudioScale;
  temporary?: boolean;
  target?: { day: string; first: string; count: number };
  editingWidth?: number;
};

// The same three months can be shown for two different selections at a
// calendar limit. Panning away follows the visible midpoint, but returning
// to the original dates should also restore the month used for navigation.
function positioned(span: StudioSpan, day?: string) {
  return {
    span,
    target: day ? { day, first: span.first, count: span.count } : undefined,
  };
}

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

function replacementDate(el: HTMLElement, old: HTMLElement, overview: boolean) {
  const { studioZoom, studioDay, studioBalance } = old.dataset;
  const day = studioZoom || studioDay || studioBalance;
  if (!day) return;
  if (!overview)
    return el.querySelector<HTMLElement>(`[data-studio-day="${day}"]`);
  const selector = studioBalance
    ? "[data-studio-balance]"
    : "[data-studio-zoom]";
  for (const button of el.querySelectorAll<HTMLElement>(selector)) {
    const { intervalStart, intervalEnd, studioZoom } = button.dataset;
    const start = intervalStart ?? studioZoom;
    if (start && intervalEnd && day >= start && day <= intervalEnd)
      return button;
  }
}

// A task crossing the edge of the window trades its bar for a date link.
// Its dependency handle also disappears at overview scale.
export function taskTimelineControl(row: HTMLElement) {
  return (
    row.querySelector<HTMLElement>(".studioOutside, .studioBar") ??
    row.querySelector<HTMLElement>(".studioName")
  );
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
  session: string,
) {
  const viewport = useRef<HTMLDivElement>(null);
  const axisFocus = useRef<{
    control: HTMLElement;
    row: HTMLElement | null;
  } | null>(null);
  const replacingFocus = useRef<HTMLElement | null>(null);
  const rememberFocus = React.useCallback((el: HTMLElement | null) => {
    const active = document.activeElement;
    axisFocus.current = null;
    if (!(active instanceof HTMLElement) || !el?.contains(active)) return;
    const row = active.matches(".studioBar, .studioOutside, .studioPin")
      ? active.closest<HTMLElement>("[data-studio-task]")
      : null;
    if (
      row ||
      active.matches(
        "[data-studio-zoom],[data-studio-day],[data-studio-balance],.studioScaleLabel",
      )
    )
      axisFocus.current = { control: active, row };
  }, []);
  const [measured, setSize] = useState({ width: 1150, left: 360, gutter: 0 });
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const label = el.querySelector<HTMLElement>(".studioLabelHead")!;
    const canvas = el.querySelector<HTMLElement>(".studioCanvas")!;
    const resize = () => {
      // Overlay scrollbars intercept the last 17 px in WebKit without
      // reducing clientWidth. Reserve the space before scrolling starts.
      // A classic scrollbar already has its own space outside clientWidth.
      const gutter =
        canvas.offsetHeight > el.clientHeight &&
        el.clientWidth === el.offsetWidth
          ? 18
          : 0;
      const width = el.clientWidth - gutter,
        left = label.offsetWidth;
      rememberFocus(el);
      setSize((prev) =>
        prev.width === width && prev.left === left && prev.gutter === gutter
          ? prev
          : { width, left, gutter },
      );
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    observer.observe(label);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [ready, rememberFocus]);
  const viewer = usePlan().s.me.id;
  // The preview changes project bounds while a pointer is held. Use the
  // original projection throughout the drag, including its final hit test.
  const [held, hold] = useState<{
    size: typeof measured;
    fit?: StudioSpan;
  } | null>(null);
  // A new selection may show the capacity row and create vertical overflow.
  // Defer only the gutter change. A real viewport resize must cancel the drag.
  const size =
    held &&
    held.size.left === measured.left &&
    held.size.width + held.size.gutter === measured.width + measured.gutter
      ? held.size
      : measured;
  const fit = useMemo(() => {
    if (held?.fit) return held.fit;
    const { start, end } = bounds(view.project, view.model);
    return { first: start, count: diff(end, start) + 1 };
  }, [held?.fit, view.project, view.model]);
  const calendar: Calendar | null = rest ? null : view.data.calendar;
  const [frame, setFrame] = useState<Frame | null>(() => {
    const setting = readZoom(viewer, "studio", session);
    if (!setting) return null;
    const selected = view.model.items.get(focus)?.start;
    const target = selected?.startsWith(month) ? selected : month + "-15";
    return {
      scale: typeof setting === "number" ? undefined : setting,
      ...positioned(
        studioAtZoom(setting, target, fit, calendar),
        setting === "全局" ? undefined : target,
      ),
    };
  });
  const show = React.useCallback(
    (next: Frame | null) => {
      // Wheel and pinch can regroup the dates without resizing the viewport.
      rememberFocus(viewport.current);
      setFrame(next);
    },
    [rememberFocus],
  );
  const span: StudioSpan =
    frame?.scale === "全局"
      ? includeStudioFit(frame.span, fit)
      : (frame?.span ?? monthSpan(month + "-01"));
  if (frame?.scale === "全局" && span !== frame.span)
    setFrame({ ...frame, span });
  const { first, count, natural, panOrigin } = span;
  const navigationDay =
    frame?.target?.first === first && frame.target.count === count
      ? frame.target.day
      : add(first, Math.floor(count / 2));
  const win = useMemo(
    () => studioWindow({ first, count, natural, panOrigin }, calendar),
    [first, count, natural, panOrigin, calendar],
  );
  const days = win.dates;
  const manualWindow = useRef<StudioSpan | undefined>(undefined);
  useLayoutEffect(() => {
    // Reuse the rendered column count. Counting the calendar a second time
    // here would slow down wheel zoom with a dense override calendar.
    if (manualWindow.current === span) writeZoom(viewer, "studio", days.length);
    manualWindow.current = undefined;
  }, [span, days.length, viewer]);
  const plot = Math.max(1, size.width - size.left);
  // The familiar month opens at a readable scale, with horizontal overflow
  // on small screens. Explicit zoom windows fit the available plot width.
  const scrollable = !frame || frame.scale === "日" || frame.scrollable;
  // A move past the last column can reveal one more working day than
  // before. Allow minimal scrolling in that case so the user can continue
  // editing without an automatic drill-down. A resize recalculates the fit.
  const minimum = scrollable ? 34 : frame?.editingWidth === plot ? 30 : 0;
  const cell = Math.max(minimum, plot / days.length);
  const width = cell * days.length;
  const columns = Math.min(
    days.length,
    Math.max(3, Math.floor(plot / cell + 1e-7)),
  );
  const overview = cell < 30;
  // Overview and daily buttons perform different actions and must never
  // share a pressed Space key. Follow the date into its new interval,
  // even if another day now has the lowest balance in that interval.
  useLayoutEffect(() => {
    const old = axisFocus.current;
    axisFocus.current = null;
    if (
      !old ||
      old.control.isConnected ||
      document.activeElement !== document.body
    )
      return;
    const el = viewport.current;
    if (!el) return;
    // When a phase, milestone or date leaves the window, focus the ruler.
    // Enter must not act on an unrelated date at the same screen position.
    const target =
      old.row && el.contains(old.row)
        ? taskTimelineControl(old.row)
        : replacementDate(el, old.control, overview);
    const next = target ?? el.querySelector<HTMLElement>(".studioCalendar");
    if (!next) return;
    replacingFocus.current = next;
    try {
      next.focus({ preventScroll: true });
    } finally {
      replacingFocus.current = null;
    }
  }, [size, overview, win]);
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
  function preset(scale: StudioScale, target = anchor(), temporary = false) {
    if (drag.current) return;
    if (!temporary) writeZoom(viewer, "studio", scale);
    change(
      {
        scale,
        ...positioned(
          studioPreset(scale, target, fit, calendar),
          scale === "月" ? target : undefined,
        ),
        temporary,
      },
      scale === "日" ? target : undefined,
    );
  }
  function navigate(m: string, day?: string) {
    if (day && day >= first && day <= win.last) return;
    if (
      !frame ||
      frame.temporary ||
      frame.scale === "全局" ||
      (!frame.scale && frame.scrollable)
    ) {
      return change(null);
    }
    const target =
      day ??
      add(
        m + "-01",
        Math.min(Number(navigationDay.slice(-2)), monthSpan(m + "-01").count) -
          1,
      );
    const next = studioAtZoom(
      frame.scale ?? days.length,
      target,
      fit,
      natural || (day && !win.visible(day)) ? null : calendar,
    );
    change(
      {
        ...frame,
        editingWidth: undefined,
        ...positioned({ ...next, natural }, target),
      },
      day,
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
        : { ...frame, span: next, scrollable },
    );
  }
  // Gesture coordinates are relative to the full ruler. For a horizontally
  // scrolled month use the visible slice, including its offset at touch-down.
  type Pivot = { x: number; day: string };
  const pinch = useRef<{
    offset: number;
    pivot?: Pivot;
    prior?: StudioZoomLevel;
    changed: boolean;
  } | null>(null);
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
  }, [overview, first, win, pivotAt, show]);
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
        : (pinch.current ??= {
            offset: scroll,
            pivot: pivotAt(pivotX),
            prior: readZoom(viewer, "studio"),
            changed: false,
          });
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
    const next = window.zoom(dir, ratio, fit.count, fit, magnification, limit);
    if (
      next.first === window.first &&
      next.count === diff(window.last, window.first) + 1
    ) {
      if (gestureStart) {
        // Returning both fingers to the original distance must also
        // restore the named preset or the unzoomed default on refresh.
        if (gestureStart.changed) {
          manualWindow.current = undefined;
          writeZoom(viewer, "studio", gestureStart.prior);
          gestureStart.changed = false;
        }
        show(frame);
        if (viewport.current) viewport.current.scrollLeft = original;
        restoreScroll.current = original;
      }
      return;
    }
    const global = next.count === fit.count && next.first === fit.first;
    if (gestureStart) gestureStart.changed = true;
    if (global) writeZoom(viewer, "studio", "全局");
    else manualWindow.current = next;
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
    if (!frame || frame.scale === "全局") return;
    if (d < first || d > win.last) {
      const next =
        !frame.scale && frame.scrollable
          ? centred(d, count)
          : {
              ...studioAtZoom(
                frame.scale ?? days.length,
                d,
                fit,
                natural || !win.visible(d) ? null : calendar,
              ),
              natural,
            };
      change({
        ...frame,
        ...positioned(next, d),
        editingWidth: !overview ? plot : undefined,
      });
    }
  }
  function showFinish(day: string) {
    // Keep the span the user was comparing. In a default month, centre
    // the completion date without hiding the work before the weekend.
    if (frame) return reveal(day);
    change(
      {
        scrollable: true,
        span: studioAtZoom(days.length, day, fit, calendar),
      },
      day,
    );
  }
  function keepEditing(day: string) {
    // An arrow press can grow a fitted plan past the daily threshold.
    // Keep the whole range and scroll by the overflow, not a week at a
    // time. Do not materialise years of daily cells after a large jump.
    if (frame?.scale === "全局" && days.length * 30 <= 2 * plot) {
      show({ ...frame, editingWidth: plot });
    } else {
      preset("日", day, true);
    }
  }
  const end = win.last;
  const rangeText =
    first.slice(0, 4) === end.slice(0, 4)
      ? first.slice(0, 4) + "年 " + md(first) + " – " + md(end)
      : first + " – " + end;
  return {
    viewport,
    replacingFocus,
    size,
    win,
    cell,
    width,
    overview,
    frame,
    columns,
    limit,
    rangeText,
    holdFit: () =>
      hold({ size, fit: frame?.scale === "全局" ? fit : undefined }),
    releaseFit: () => hold(null),
    month: frame ? navigationDay.slice(0, 7) : month,
    grab: gesture.grab,
    cancelGesture: gesture.cancelGesture,
    touch,
    keys,
    preset,
    step,
    reveal,
    showFinish,
    keepEditing,
    navigate,
    natural,
    hideRest: () => {
      if (frame && natural) show({ ...frame, span: { first, count } });
    },
    drill: (d: string) => preset("日", d, true),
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
