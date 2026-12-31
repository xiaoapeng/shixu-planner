import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { md, week, work, type Calendar } from "../../domain/calendar";
import type { Mark } from "../../domain/plan";
import { milestoneCaptions } from "../taskLabels";
import type { Studio } from "./draft";
import type { RowPorts } from "./studioWires";
import {
  deadlineLayout,
  lowestBalance,
  markerLabels,
  phaseBands,
  scaleTicks,
} from "./scale";
import "./StudioScale.css";

export { studioMarks } from "./scale";

type Scale = {
  days: string[];
  ticks: Tick[];
  cell: number;
  first: string;
  last: string;
  onZoom: (day: string) => void;
};

// A title alone can't be read on touch screens. Open the same list on tap
// or Enter, keeping Escape local to the list rather than exiting the studio.
function ScaleLabel({ title, text }: { title: string; text: string }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const detail = useRef<HTMLElement>(null);
  // The ruler can regroup after a resize. Follow the label after layout,
  // leaving the open list mounted so its scroll position survives rotation.
  useLayoutEffect(() => {
    const panel = detail.current;
    if (!anchor || !panel) return;
    const view = anchor.closest(".studioView");
    const ruler = view?.querySelector<HTMLElement>(".studioCalendar");
    const corner = view?.querySelector(".studioHead .studioLabelHead");
    const inRow = !!anchor.closest(".studioRow");
    const balance = inRow && view?.querySelector(".studioBalance");
    let resizing: number | undefined;
    const position = (event?: Event) => {
      // A scroll from the previous layout can arrive in the same frame as
      // resize, before the ruler has regrouped and restored its focused row.
      if (event?.type === "resize") {
        if (resizing !== undefined) cancelAnimationFrame(resizing);
        resizing = requestAnimationFrame(() => {
          resizing = undefined;
        });
      }
      const rect = anchor.getBoundingClientRect();
      const bounds = view?.getBoundingClientRect();
      // The detail is portalled into the dialog. Don't let a row scrolled
      // behind the sticky header or footer leave its detail over the tools.
      if (
        event?.type === "scroll" &&
        resizing === undefined &&
        bounds &&
        corner
      ) {
        const head = corner.getBoundingClientRect();
        const end = balance
          ? balance.getBoundingClientRect().top
          : bounds.bottom;
        if (
          rect.right <= head.right ||
          rect.left >= bounds.right ||
          (inRow && (rect.bottom <= head.bottom || rect.top >= end))
        ) {
          setAnchor(undefined);
          if (document.activeElement === anchor)
            ruler?.focus({ preventScroll: true });
          return;
        }
      }
      const { width, height } = panel.getBoundingClientRect();
      const top = Math.max(8, bounds?.top ?? 0);
      const bottom = Math.min(
        window.innerHeight - 8,
        bounds?.bottom ?? Infinity,
      );
      panel.style.left =
        Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + "px";
      const below = rect.bottom + 2;
      const above = rect.top - height - 2;
      const preferred = below + height > bottom && above >= top ? above : below;
      panel.style.top =
        Math.max(top, Math.min(preferred, bottom - height)) + "px";
    };
    position();
    window.addEventListener("resize", position);
    view?.addEventListener("scroll", position);
    return () => {
      if (resizing !== undefined) cancelAnimationFrame(resizing);
      window.removeEventListener("resize", position);
      view?.removeEventListener("scroll", position);
    };
  });
  return (
    <button
      type="button"
      className="studioScaleLabel"
      aria-label={title}
      aria-expanded={!!anchor}
      onClick={(e) => {
        e.currentTarget.focus({ preventScroll: true });
        setAnchor(anchor ? undefined : e.currentTarget);
      }}
      onBlur={() => setAnchor(undefined)}
      onKeyDown={(e) => {
        if (!detail.current) return;
        if (e.key === "Escape") {
          e.preventDefault();
          setAnchor(undefined);
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          detail.current.scrollTop += e.key === "ArrowDown" ? 44 : -44;
        }
      }}
    >
      {text}
      {anchor &&
        createPortal(
          <em
            className="studioScaleDetail"
            ref={detail}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {title}
          </em>,
          anchor.closest("dialog") ?? document.body,
        )}
    </button>
  );
}

type Tick = ReturnType<typeof scaleTicks>[number];
function tickLabel({ date, last, unit }: Tick, width: number) {
  const year = date.slice(0, 4);
  const endYear = last.slice(0, 4);
  if (unit === "year")
    return year === endYear ? ["", year + "年"] : [year + "起", endYear + "止"];
  if (year !== endYear) {
    const end = (d: string) =>
      (width >= 68 ? d.slice(0, 4) : d.slice(2, 4)) + "/" + md(d);
    return [end(date), end(last)];
  }
  if (unit === "week")
    return [
      year + "年",
      width >= 80 && date !== last ? md(date) + "–" + md(last) : md(date),
    ];
  const label = (month: number) =>
    unit === "quarter" ? "Q" + Math.ceil(month / 3) : String(month);
  const from = label(+date.slice(5, 7));
  const to = label(+last.slice(5, 7));
  return [
    year + "年",
    (from === to ? from : from + "–" + to) + (unit === "month" ? "月" : ""),
  ];
}

// Snap shared boundaries, never each width in isolation. This keeps the
// clickable date and capacity cells aligned without cumulative rounding.
function dayWidth(index: number, cell: number) {
  return Math.round((index + 1) * cell) - Math.round(index * cell);
}

// A narrower ruler may merge an earlier label into the focused one. Keep
// that button's identity through both the merge and the reverse split.
function useLabelKey() {
  const [focused, setFocused] = useState<string>();
  return (items: (Mark | string)[]) => {
    const key = (item: Mark | string) =>
      typeof item === "string" ? item : item.id;
    const id = items.length
      ? key(items.find((item) => key(item) === focused) ?? items[0])
      : undefined;
    return {
      id,
      onFocus: () => setFocused(id),
      onBlur: () => setFocused(undefined),
    };
  };
}

export function StudioDeadlines({
  dates,
  ports,
  days,
  cell,
  first,
  last,
}: Pick<Scale, "days" | "cell" | "first" | "last"> & {
  dates: string[];
  ports?: RowPorts;
}) {
  const deadlineKey = useLabelKey();
  const lines = deadlineLayout(dates, days, cell, first, last, ports);
  return lines.map(({ left, dates: group, label }) => {
    const { id, ...focus } = deadlineKey(label?.dates ?? []);
    const text =
      label &&
      md(label.dates[0]) +
        " 截止" +
        (label.dates.length > 1 ? " +" + (label.dates.length - 1) : "");
    return (
      <i
        key={id ? "label:" + id : "line:" + group[0]}
        {...focus}
        className="studioDeadline"
        style={{ left }}
        title={"阶段截止 " + group.join("、")}
      >
        {label && text && (
          <span
            className={label.below ? "below" : undefined}
            style={{
              left: label.left + label.width / 2 - left - 2,
              maxWidth: label.width,
            }}
          >
            {dates.length > 1 ? (
              <ScaleLabel
                title={label.dates.map((d) => "阶段截止 " + d).join("\n")}
                text={text}
              />
            ) : (
              text
            )}
          </span>
        )}
      </i>
    );
  });
}

export function StudioCalendar({
  days,
  ticks,
  cell,
  first,
  last,
  ctx,
  hint,
  onStart,
  onZoom,
  marks,
}: Scale & {
  ctx: Studio;
  hint: string;
  onStart?: (day: string) => void;
  marks: Map<number, Mark[]>;
}) {
  const crossMonth = first.slice(0, 7) !== last.slice(0, 7);
  const bands = phaseBands(ctx.phases, days, cell, first, last);
  const labels = markerLabels(marks, days, cell);
  const captions = useMemo(
    () => milestoneCaptions(ctx.project.marks),
    [ctx.project.marks],
  );
  const phaseKey = useLabelKey();
  const markKey = useLabelKey();
  return (
    <>
      <div className="studioPhases">
        {bands.map(({ offset, count, color, phases }) => {
          const { id, ...focus } = phaseKey(phases);
          const title = phases
            .map((p) => p.name + " · " + p.from + " 至 " + p.to)
            .join("\n");
          return (
            <span
              key={id ? "phase:" + id : days[offset]}
              {...focus}
              className={
                "phase" +
                color +
                (title && count * cell < 30 ? " studioNarrowPhase" : "")
              }
              title={title || "阶段外"}
              style={{
                width: count * cell,
                justifyContent:
                  offset > days.length / 2 ? "flex-end" : "flex-start",
              }}
            >
              {title ? (
                <ScaleLabel
                  title={title}
                  text={
                    color === 4
                      ? "休息日阶段"
                      : phases.length > 1 && count * cell >= 125
                        ? phases.map((p) => p.name).join(" → ")
                        : phases.length > 1 || count * cell < 30
                          ? phases.length + "段"
                          : phases[0].name
                  }
                />
              ) : count * cell < 52 ? (
                "—"
              ) : (
                "阶段外"
              )}
            </span>
          );
        })}
      </div>
      <div className="studioMarks">
        {labels.map(({ left, width, marks, showDate }) => {
          const { id, ...focus } = markKey(marks);
          const title = marks.map((m) => captions.get(m.id)!.full).join("\n");
          const firstMark = marks[0];
          const text =
            "◆ " +
            (cell < 30 || marks.length > 1 || showDate
              ? md(firstMark.date) + " "
              : "") +
            (marks.length === 1
              ? firstMark.name
              : width < 128
                ? "+" + (marks.length - 1)
                : width >= 115 * marks.length
                  ? captions.get(firstMark.id)!.short +
                    marks
                      .slice(1)
                      .map(
                        (m) =>
                          " · " + md(m.date) + " " + captions.get(m.id)!.short,
                      )
                      .join("")
                  : Array.from(firstMark.name)
                      .slice(0, Math.floor((width - 83) / 12))
                      .join("") +
                    " +" +
                    (marks.length - 1));
          return (
            <span
              key={id}
              {...focus}
              title={title}
              style={{ left, maxWidth: width }}
            >
              <ScaleLabel title={title} text={text} />
            </span>
          );
        })}
      </div>
      <div className="studioDays">
        {cell >= 30
          ? days.map((day, index) => {
              const working = work(day, ctx.data.calendar);
              const weekday = "周" + "日一二三四五六"[week(day)];
              const nextMonth =
                day.slice(0, 7) !== days[index - 1]?.slice(0, 7);
              return (
                <button
                  type="button"
                  key={day}
                  data-studio-day={day}
                  style={{ flexBasis: dayWidth(index, cell) }}
                  aria-label={day}
                  aria-disabled={!onStart || undefined}
                  title={
                    day + " " + weekday + (working ? " 工作日" : " 休息日")
                  }
                  className={
                    (hint === day ? "aim " : "") +
                    (working ? "" : "rest ") +
                    (crossMonth && nextMonth ? "studioMonthStart " : "") +
                    (crossMonth && cell < 40 ? "studioSmallDate" : "")
                  }
                  onClick={() => onStart?.(day)}
                >
                  <small>
                    {crossMonth && nextMonth ? day.slice(0, 4) : weekday}
                  </small>
                  {crossMonth ? md(day) : Number(day.slice(8))}
                </button>
              );
            })
          : ticks.map((tick) => {
              const { date, last, count } = tick;
              const [band, label] = tickLabel(tick, count * cell);
              const title = date + " 至 " + last + "，放大查看";
              return (
                <button
                  type="button"
                  key={"zoom:" + date}
                  data-studio-zoom={date}
                  data-interval-end={last}
                  title={title}
                  aria-label={title}
                  className={
                    "studioScaleTick" +
                    (hint >= date && hint <= last ? " aim" : "")
                  }
                  style={{ flexBasis: count * cell }}
                  onClick={() => onZoom(date)}
                >
                  {band && <small>{band}</small>}
                  {label}
                </button>
              );
            })}
      </div>
    </>
  );
}

export function StudioBalanceCells({
  days,
  ticks,
  cell,
  first,
  last,
  available,
  calendar,
  onZoom,
}: Scale & { available: number[]; calendar?: Calendar }) {
  // Scrolling the task list remounts rows but does not change daily capacity.
  const lows = useMemo(
    () => ticks.map((tick) => lowestBalance(tick, days, available, calendar)),
    [ticks, days, available, calendar],
  );
  return (
    <>
      {cell >= 30
        ? available.map((n, i) => (
            <div
              key={days[i]}
              data-axis-overlay=""
              className={n < 0 ? "excess" : ""}
              title={days[i] + " 剩余 " + n + " 人日"}
              style={{
                flexBasis: dayWidth(i, cell),
                fontSize:
                  n < 0
                    ? Math.min(12, (cell - 2) / (String(n).length * 0.55))
                    : undefined,
              }}
            >
              {n}
              <i style={{ width: Math.max(0, Math.min(100, n * 100)) + "%" }} />
            </div>
          ))
        : ticks.map((tick, index) => {
            const low = lows[index];
            const day = low?.day ?? tick.date;
            const excess = !!low && low.value < 0;
            const title =
              tick.date +
              " 至 " +
              tick.last +
              " · " +
              (low
                ? day +
                  (excess ? " 最大缺口 " : " 最低余量 ") +
                  Math.abs(low.value) +
                  " 人日"
                : "无工作日") +
              "，放大查看";
            return (
              <button
                type="button"
                key={day}
                className={
                  "studioScaleBalance" +
                  (excess ? " excess" : "") +
                  (tick.count * cell < 56 ? " compact" : "")
                }
                data-studio-balance={day}
                data-interval-start={tick.date}
                data-interval-end={tick.last}
                data-axis-overlay=""
                title={title}
                aria-label={title}
                style={{ flexBasis: tick.count * cell }}
                onClick={() => onZoom(day)}
              >
                {low ? (
                  <>
                    <small>
                      {first.slice(0, 4) !== last.slice(0, 4)
                        ? day.slice(2, 4) + "/"
                        : ""}
                      {md(day)}
                    </small>
                    {excess ? "缺 " : "余 "}
                    {Math.abs(low.value)}
                  </>
                ) : (
                  "休"
                )}
              </button>
            );
          })}
    </>
  );
}
