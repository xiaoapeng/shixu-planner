import React, { useEffect, useRef } from "react";
import { Minus, Plus, Layers3, Flag, X } from "lucide-react";
import { usePlan, usePopupEscape } from "./common";
import { week, work, natural, type Calendar } from "../domain/plan";
import {
  shiftSpan,
  dateWindow,
  type ruler,
  type Span,
} from "../domain/timeline";
import { wheelAction } from "./shortcuts";
import { trackDrag } from "./drag";
import { startTouch, type TouchEdit } from "./touch";
import { readZoom, writeZoom, type ZoomValue } from "./zoomPreferences";

type Zoom = (
  direction: number,
  ratio: number,
  magnification?: number,
  pivotX?: number,
) => void;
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
  const cancel = useRef<(() => boolean) | undefined>(undefined);
  const mounted = useRef<HTMLDivElement | null>(null);
  // A press alone is not a drag. Only consume Escape for an active gesture.
  const cancelGesture = React.useCallback(() => {
    const stop = cancel.current;
    cancel.current = undefined;
    return stop?.() ?? false;
  }, []);
  React.useLayoutEffect(() => {
    // A suspended studio keeps the camera but removes its ruler. Document
    // listeners can otherwise pan the replacement with the previous press.
    if (mounted.current !== root.current) {
      cancelGesture();
      mounted.current = root.current;
    }
    current.current = { columns: count, pan, zoom };
  });
  React.useLayoutEffect(
    () => () => {
      cancelGesture();
    },
    [cancelGesture],
  );
  function touch(
    e: React.PointerEvent<HTMLElement>,
    edit?: TouchEdit,
    takeOverDrag?: () => void,
  ) {
    if (disabled || !root.current || !e.isPrimary) return;
    e.stopPropagation();
    cancelGesture();
    cancel.current = startTouch(
      root.current,
      e.nativeEvent,
      () => current.current,
      edit,
      takeOverDrag,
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
      const ruler = ".timeRuler,.wavePlot,[data-axis-ruler]";
      const hovered = e.target.closest<HTMLElement>(
        ruler + ",.loadPlot,.lane,[data-axis-track]",
      );
      // Wires and capacity cells use the ruler's geometry for panning and
      // zooming, but leave ordinary vertical scrolling to the browser.
      const action = wheelAction(e, hovered?.matches(ruler) ?? false);
      if (action === "scroll") return;
      const overDates = hovered ?? e.target.closest("[data-axis-overlay]");
      const track =
        hovered ??
        (overDates || e.ctrlKey || e.metaKey
          ? el!.querySelector<HTMLElement>(ruler)
          : null);
      if (!track) return;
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
        overDates ? (e.clientX - rect.left) / rect.width : 0.5,
        undefined,
        overDates ? e.clientX : undefined,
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
    cancelGesture();
    motion.current.dragging = true;
    cancel.current = trackDrag(
      e,
      move,
      move,
      () => {
        cancel.current = undefined;
        motion.current.dragging = false;
      },
      e.currentTarget.hasAttribute("data-axis-ruler") &&
        e.currentTarget !== e.target,
    );
  }
  return { grab, touch, cancelGesture };
}
export function useTimeline(
  root: React.RefObject<HTMLDivElement | null>,
  page: "schedule" | "workload",
  span: Span,
  change: (s: Span, restored?: boolean) => void,
  limit: number,
  disabled = false,
  fit?: Span,
  fixed = false,
  override?: ReturnType<typeof dateWindow>,
) {
  const { s, showRest } = usePlan();
  const { first, count } = span;
  const calendar = showRest ? null : s.data.calendar;
  const win = React.useMemo(
    () => override ?? dateWindow({ first, count }, calendar),
    [first, count, calendar, override],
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
  const manual = useRef<Span | undefined>(undefined);
  const pinch = useRef<{
    span: Span;
    prior?: ZoomValue<"schedule" | "workload">;
  } | undefined>(undefined);
  React.useLayoutEffect(() => {
    lastSpan.current = span;
    // Only a deliberate zoom can replace a preference. Use the actual
    // rendered column count, including folded gaps, after the change.
    const next = manual.current;
    manual.current = undefined;
    if (next?.first !== first || next.count !== count) return;
    if (page === "schedule" && first === fit?.first && count === fit.count)
      writeZoom(s.me.id, page, "全局");
    else if (page === "workload" && count === 14)
      writeZoom(s.me.id, page, "双周");
    else writeZoom(s.me.id, page, columns);
  }, [span, page, first, count, fit, columns, s.me.id]);
  const zoom: Zoom = (dir, at, magnification) => {
    const next = win.zoom(dir, at, limit, fit, magnification);
    const previous = lastSpan.current;
    if (next.count === previous.count && next.first === previous.first) return;
    lastSpan.current = next;
    if (magnification !== undefined) {
      // The pinch handler closes over its starting span. A return to that
      // span restores both the preset button and the saved preference.
      if (pinch.current?.span !== span)
        pinch.current = { span, prior: readZoom(s.me.id, page) };
      if (next.count === span.count && next.first === span.first) {
        manual.current = undefined;
        writeZoom(s.me.id, page, pinch.current.prior);
        change(span, true);
        return;
      }
    }
    manual.current = next;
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
  markers = false,
  reset,
}: {
  axis: ReturnType<typeof useTimeline>;
  layout: Scale;
  calendar: Calendar;
  markers?: boolean;
  reset: () => void;
}) {
  const daily = layout.unit === "day";
  const { p, open, edit, day: now } = usePlan();
  const rulerRef = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [picked, pick] = React.useState<{
    index: number;
    layout: Scale;
    project: string;
  }>();
  const dates = axis.win.dates;
  const enabled = markers && edit && dates.length > 0;
  const active =
    enabled && picked?.layout === layout && picked.project === p.id
      ? picked.index
      : -1;
  const date = dates[active];
  const dismiss = () => pick(undefined);
  usePopupEscape(!!date, () => {
    dismiss();
    rulerRef.current?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!date) return;
    const events = new AbortController();
    const leave = (e: Event) => {
      if (!popup.current?.contains(e.target as Node)) pick(undefined);
    };
    document.addEventListener("pointerdown", leave, {
      capture: true,
      signal: events.signal,
    });
    document.addEventListener("wheel", leave, {
      capture: true,
      passive: true,
      signal: events.signal,
    });
    return () => events.abort();
  }, [date]);
  function choose(index: number) {
    // A placeholder has no editable date. Keyboard selection skips over it.
    const direction = active >= 0 && index < active ? -1 : 1;
    if (dates[index] && axis.win.gapAt(dates[index])) {
      index += active < 0 && !dates[index + 1] ? -1 : direction;
    }
    if (enabled && dates[index]) pick({ index, layout, project: p.id });
  }
  function create(kind: "phase" | "mark") {
    dismiss();
    rulerRef.current?.focus({ preventScroll: true });
    open(kind, undefined, undefined, date);
  }
  const hint =
    (enabled ? "点击日期添加阶段或里程碑 · 按回车键选择日期 · " : "") +
    "横向滑动平移 · 双指缩放 · 表头滚轮缩放 · 图中 Ctrl + 滚轮缩放 · 双击复位 · 左右方向键平移 · 加减键缩放";
  const occupied = date && p.phases.find((v) => v.date === date);
  const unavailable = date && (date < p.from || date > p.to);
  return (
    <>
      <div
        ref={rulerRef}
        className={enabled ? "timeRuler addByDate" : "timeRuler"}
        data-unit={layout.unit}
        tabIndex={0}
        role="group"
        aria-label={"日期轴，" + hint}
        title={hint}
        onPointerDown={axis.grab}
        onClick={(e) => {
          if (!enabled || e.detail > 1) return;
          const el = e.currentTarget;
          const r = el.getBoundingClientRect();
          if (
            e.clientY <
            el.querySelector(".timeTicks")!.getBoundingClientRect().top
          )
            return;
          const index = Math.floor(
            ((e.clientX - r.left) * dates.length) / r.width,
          );
          if (dates[index] && !axis.win.gapAt(dates[index])) choose(index);
        }}
        onKeyDown={(e) => {
          if (enabled && e.key === "Enter") {
            e.preventDefault();
            if (date)
              popup.current
                ?.querySelector<HTMLButtonElement>(
                  ".dateChoices button:not(:disabled)",
                )
                ?.focus();
            else choose(Math.floor(dates.length / 2));
          } else if (date && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
            e.preventDefault();
            choose(active + (e.key === "ArrowLeft" ? -1 : 1));
          } else axis.keys(e);
        }}
        onDoubleClick={() => {
          dismiss();
          reset();
        }}
      >
        {!layout.ticks.length && (
          <span className="noWork">当前区间无工作日</span>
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
                className={
                  (rest ? "rest " : "") +
                  (current ? "isToday" : "") +
                  (date && d <= date && date <= t.last ? " pickedDate" : "")
                }
                title={title + " · " + hint}
              >
                {daily && !axis.win.gapAt(d) && (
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
      {date && (
        <div
          className="dateActions"
          ref={popup}
          role="group"
          aria-label={date + " 添加"}
          style={{
            left:
              "clamp(4px, calc(var(--side) + var(--total) * " +
              (active + 0.5) / dates.length +
              " - 110px), 100% - 224px)",
          }}
        >
          <div>
            <strong>{date}</strong>
            <small>{work(date, calendar) ? "工作日" : "休息日"}</small>
            <button
              type="button"
              className="icon tiny push"
              aria-label="关闭日期菜单"
              onClick={dismiss}
            >
              <X />
            </button>
          </div>
          <div className="dateChoices">
            <button
              type="button"
              disabled={!!occupied || !!unavailable}
              onClick={() => create("phase")}
            >
              <Layers3 />
              添加阶段
            </button>
            <button type="button" onClick={() => create("mark")}>
              <Flag />
              添加里程碑
            </button>
          </div>
          {occupied ? (
            <small>已有阶段「{occupied.name}」</small>
          ) : unavailable ? (
            <small>项目周期外仅可添加里程碑</small>
          ) : null}
        </div>
      )}
    </>
  );
}
