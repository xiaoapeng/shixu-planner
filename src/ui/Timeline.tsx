import React, { useEffect, useRef } from "react";
import { Minus, Plus } from "lucide-react";
import { usePlan } from "./common";
import { week, work, natural, type Calendar } from "../domain/plan";
import { today } from "../runtime";
import {
  shiftSpan,
  dateWindow,
  type ruler,
  type Span,
} from "../domain/timeline";
import { wheelAction } from "./shortcuts";
import { trackDrag } from "./drag";
import { startTouch, type TouchEdit } from "./touch";

type Zoom = (direction: number, ratio: number, magnification?: number) => void;
type Pan = (days: number) => void;
export function useAxisGestures(
  root: React.RefObject<HTMLDivElement | null>,
  count: number,
  pan: Pan,
  zoom: Zoom,
  disabled = false,
) {
  const motion = useRef({ wheel: 0, horizontal: 0, time: 0, dragging: false });
  const current = useRef({ columns: count, pan, zoom });
  const cancel = useRef<(() => void) | undefined>(undefined);
  React.useLayoutEffect(() => {
    current.current = { columns: count, pan, zoom };
  });
  React.useLayoutEffect(() => () => cancel.current?.(), []);
  function touch(e: React.PointerEvent<HTMLElement>, edit?: TouchEdit) {
    if (disabled || !root.current || !e.isPrimary) return;
    e.stopPropagation();
    cancel.current?.();
    cancel.current = startTouch(
      root.current,
      e.nativeEvent,
      () => current.current,
      edit,
    );
  }
  useEffect(() => {
    const el = root.current;
    if (!el || disabled) return;
    const state = motion.current;
    function wheel(e: WheelEvent) {
      if (
        !(e.target instanceof Element) ||
        state.dragging ||
        e.defaultPrevented
      )
        return;
      const hovered = e.target.closest<HTMLElement>(
        ".timeRuler,.wavePlot,.loadPlot,.lane",
      );
      const track =
        hovered ??
        (e.ctrlKey || e.metaKey
          ? el!.querySelector<HTMLElement>(".timeRuler,.wavePlot")
          : null);
      if (!track) return;
      const action = wheelAction(e, track.matches(".timeRuler,.wavePlot"));
      if (action === "scroll") return;
      if (e.cancelable) e.preventDefault();
      const rect = track.getBoundingClientRect();
      if (e.timeStamp - state.time > 180) {
        state.wheel = 0;
        state.horizontal = 0;
      }
      state.time = e.timeStamp;
      const factor = e.deltaMode === 0 ? 1 : 32;
      if (action === "pan") {
        state.horizontal +=
          ((e.deltaX || e.deltaY) * factor * count) / rect.width;
        const n = Math.trunc(state.horizontal);
        if (n) {
          state.horizontal -= n;
          pan(n);
        }
        return;
      }
      if (Math.sign(e.deltaY) !== Math.sign(state.wheel)) state.wheel = 0;
      state.wheel += e.deltaY * factor;
      if (
        Math.abs(state.wheel) < (e.ctrlKey && Math.abs(e.deltaY) < 4 ? 8 : 35)
      )
        return;
      zoom(
        -Math.sign(state.wheel),
        hovered ? (e.clientX - rect.left) / rect.width : 0.5,
      );
      state.wheel = 0;
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [root, count, pan, zoom, disabled]);
  function grab(
    e: React.PointerEvent<HTMLElement>,
    width = e.currentTarget.getBoundingClientRect().width,
  ) {
    if (disabled || !e.isPrimary || e.button !== 0) return;
    if (e.pointerType === "touch") return touch(e);
    const start = e.clientX;

    let prior = 0;
    const move = (x: number) => {
      const delta = Math.round(((start - x) * count) / width);
      if (delta !== prior) {
        prior = delta;
        pan(delta);
      }
    };
    motion.current.dragging = true;
    trackDrag(e, move, move, () => {
      motion.current.dragging = false;
    });
  }
  return { grab, touch };
}
export function useTimeline(
  root: React.RefObject<HTMLDivElement | null>,
  span: Span,
  change: (s: Span) => void,
  limit: number,
  disabled = false,
  fit?: Span,
  fixed = false,
) {
  const { s, showRest } = usePlan();
  const { first, count } = span;
  const calendar = showRest ? null : s.data.calendar;
  const win = React.useMemo(
    () => dateWindow({ first, count }, calendar),
    [first, count, calendar],
  );
  const columns = win.dates.length || count;
  const pan = (n: number) => {
    if (fixed) return;
    const next = win.pan(n);
    change(next.count <= limit ? next : shiftSpan(span, n));
  };
  // One pinch uses the span at touchdown. Ignore sub-cell motion, but
  // allow pinching back to that original span without lifting a finger.
  const lastSpan = useRef(span);
  React.useLayoutEffect(() => {
    lastSpan.current = span;
  }, [span]);
  const zoom: Zoom = (dir, at, magnification) => {
    const next = win.zoom(dir, at, limit, fit, magnification);
    const previous = lastSpan.current;
    if (next.count === previous.count && next.first === previous.first) return;
    lastSpan.current = next;
    change(next);
  };
  const { grab, touch } = useAxisGestures(root, columns, pan, zoom, disabled);
  function background(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType === "touch" || e.target === e.currentTarget) grab(e);
  }
  function keys(e: React.KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = e.shiftKey ? 7 : 1;
    switch (e.key) {
      case "ArrowLeft":
        pan(-step);
        break;
      case "ArrowRight":
        pan(step);
        break;
      case "+":
      case "=":
        zoom(1, 0.5);
        break;
      case "-":
        zoom(-1, 0.5);
        break;
      default:
        return;
    }
    e.preventDefault();
  }
  return {
    grab,
    touch,
    background,
    keys,
    zoom,
    count: columns,
    limit: count >= limit ? columns : Math.max(columns + 1, limit),
    win,
  };
}

export function RestToggle() {
  const { showRest, setShowRest } = usePlan();
  return (
    <label
      className="restSwitch"
      title="按工作组日历显示或隐藏休息日，保留调休补班"
    >
      <input
        type="checkbox"
        checked={showRest}
        onChange={(e) => setShowRest(e.target.checked)}
      />
      显示休息日
    </label>
  );
}
export function ZoomButtons({
  zoom,
  count,
  limit,
}: {
  zoom: Zoom;
  count: number;
  limit: number;
}) {
  return (
    <div className="zoomButtons">
      <button
        type="button"
        className="icon tiny"
        title={count >= limit ? "已显示最大时间范围" : "缩小时间轴"}
        aria-label="缩小时间轴"
        disabled={count >= limit}
        onClick={() => zoom(-1, 0.5)}
      >
        <Minus />
      </button>
      <button
        type="button"
        className="icon tiny"
        title="放大时间轴"
        aria-label="放大时间轴"
        disabled={count <= 3}
        onClick={() => zoom(1, 0.5)}
      >
        <Plus />
      </button>
    </div>
  );
}

type Scale = ReturnType<typeof ruler>;
export function TimeRuler({
  axis,
  layout,
  calendar,
  reset,
}: {
  axis: ReturnType<typeof useTimeline>;
  layout: Scale;
  calendar: Calendar;
  reset: () => void;
}) {
  const now = today(),
    daily = layout.unit === "day";
  const hint =
    "横滑平移 · 双指缩放 · 表头滚轮或图中 Ctrl + 滚轮缩放 · 双击复位 · 左右键移动 · 加减键缩放";
  return (
    <div
      className={"timeRuler " + layout.unit}
      tabIndex={0}
      role="group"
      aria-label={"日期轴，" + hint}
      title={hint}
      onPointerDown={axis.grab}
      onKeyDown={axis.keys}
      onDoubleClick={reset}
    >
      {!layout.ticks.length && (
        <span className="noWork">这段时间没有工作日</span>
      )}
      <div className="timeBands">
        {layout.bands.map((b) => (
          <span key={b.date} style={{ flexGrow: b.count }}>
            {b.label}
          </span>
        ))}
      </div>
      <div className="timeTicks">
        {layout.ticks.map((t) => {
          const d = t.date,
            rest = daily && !work(d, calendar);
          const current = daily && d === now;
          const title = daily
            ? d + (rest ? " 休息日" : " 工作日")
            : d + " 至 " + t.last;
          return (
            <span
              key={d}
              style={{ flexGrow: t.count }}
              className={(rest ? "rest " : "") + (current ? "isToday" : "")}
              title={title + " · " + hint}
            >
              {daily && (
                <small>
                  {work(d, calendar) === natural(d) ? (
                    "日一二三四五六"[week(d)]
                  ) : (
                    <em>{rest ? "休" : "班"}</em>
                  )}
                </small>
              )}
              <b>{t.label}</b>
            </span>
          );
        })}
      </div>
    </div>
  );
}
