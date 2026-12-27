import { useRef, useState, type PointerEvent } from "react";
import {
  add,
  diff,
  fmt,
  validDate,
  work,
  type Calendar,
  type Item,
  type Project,
  type Slot,
} from "../domain/plan";
import { overheadRange, phaseRate, type Overhead } from "../domain/overhead";
import "./OverheadWave.css";

type Span = { from: string; to: string };
export type Selection = { anchor: string; range?: Span };
type Gesture = { id: number; x: number; start: string; opposite?: string };
type Props = {
  input: Overhead;
  project: Project;
  calendar: Calendar;
  phases: Project["phases"];
  span: Span;
  preview: Item;
  conflicts: Slot[];
  disabled: boolean;
  selection?: Selection;
  select: (s?: Selection) => void;
  onRange: (
    value:
      | { scope: "project" }
      | { scope: "phase"; phaseId: string }
      | ({ scope: "custom" } & Span),
  ) => void;
  onRate: (id: string, value: string) => void;
};

function ordered(a: string, b: string) {
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

// Each column is a calendar day. Only the authoritative workday slots
// contribute height. Batch the rectangles in one path for long projects.
function wavePath(slots: Slot[], start: string, peak: number) {
  return slots
    .map(({ day, load }) => {
      const h = (100 * load) / peak;
      return h > 0
        ? "M" + diff(day, start) + " 100v-" + h + "h1v" + h + "Z"
        : "";
    })
    .join("");
}

export function OverheadWave({
  input,
  project,
  calendar,
  phases,
  span,
  preview,
  conflicts,
  disabled,
  selection,
  select,
  onRange,
  onRate,
}: Props) {
  const gesture = useRef<Gesture | null>(null);
  const [hover, point] = useState("");
  const remembered = useRef(new Map<string, number>());
  const perPhase = input.mode === "phases";
  const visible =
    validDate(span.from) &&
    validDate(span.to) &&
    span.from <= span.to &&
    diff(span.to, span.from) <= 3653;
  // Keep the scale stable until release, including custom dates outside the project.
  const start = visible && span.from < project.from ? span.from : project.from;
  const end = visible && span.to > project.to ? span.to : project.to;
  const length = diff(end, start) + 1;
  const active = selection?.range ?? (visible ? span : undefined);
  const left = active ? diff(active.from, start) : 0;
  const right = active ? diff(active.to, start) + 1 : 0;
  const pos = (n: number) => (100 * n) / length + "%";
  const peak = preview.slots.reduce((n, s) => Math.max(n, s.load), 1);
  const workDays = preview.timeline.length;
  const byId = phases.find((p) => p.id === input.phaseId);
  const pending = selection && !selection.range;
  const cursor = pending && !hover ? selection.anchor : hover;
  const cursorLoad =
    preview.slots.find((slot) => slot.day === cursor)?.load ?? 0;
  const focused = selection?.range
    ? "手选日期"
    : perPhase
      ? "分阶段"
      : input.scope === "project"
        ? "全周期"
        : input.scope === "phase"
          ? byId?.name
          : "手选日期";
  const value = (id: string) => Math.round(100 * phaseRate(input, id));
  function choose(id: string) {
    if (disabled) return;
    if (!perPhase) return onRange({ scope: "phase", phaseId: id });
    const rate = value(id);
    if (rate) remembered.current.set(id, rate);
    onRate(id, rate ? "0" : String(remembered.current.get(id) ?? 10));
  }
  function dateAt(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(((e.clientX - box.left) * length) / box.width);
    return add(start, Math.min(length - 1, Math.max(0, i)));
  }
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (disabled || !e.isPrimary || e.button !== 0) return;
    const edge = (e.target as HTMLElement).dataset.edge;
    point("");
    gesture.current = {
      id: e.pointerId,
      x: e.clientX,
      start: dateAt(e),
      opposite:
        edge === "from" ? span.to : edge === "to" ? span.from : undefined,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLDivElement>, done = false) {
    const g = gesture.current;
    if (!g && !done && e.pointerType === "mouse") point(dateAt(e));
    if (!g || e.pointerId !== g.id || disabled) return;
    if (done) {
      gesture.current = null;
      point("");
    }
    const day = dateAt(e);
    const dragged = Math.abs(e.clientX - g.x) >= 4 || !!selection?.range;
    if (perPhase) {
      if (done && !dragged) {
        const phase = phases.filter((p) => p.date <= day).at(-1);
        if (phase) choose(phase.id);
      }
      return;
    }
    if (!done && !dragged) return;
    if (done && !dragged && !pending) {
      select({ anchor: day });
      return;
    }
    const anchor = dragged ? (g.opposite ?? g.start) : selection!.anchor;
    const range = ordered(anchor, day);
    if (done) onRange({ scope: "custom", ...range });
    else select({ anchor, range });
  }
  function cancel(e: PointerEvent<HTMLDivElement>) {
    if (gesture.current?.id !== e.pointerId) return;
    gesture.current = null;
    if (selection?.range) select();
  }
  const finite = Number.isFinite(peak) && Number.isFinite(preview.task.days);
  const summary =
    active && finite && (input.mode !== "fixed" || workDays)
      ? fmt(preview.task.days) + " 人日"
      : "—";
  return (
    <section className="reservationWave" aria-label="公共投入波形">
      <div className="reservationHeading">
        <b>{focused}</b>
        <strong>{summary}</strong>
      </div>
      <div className="reservationCaption">
        {active
          ? active.from + " 至 " + active.to + " · " + workDays + " 个工作日"
          : "请核对起止日期"}
      </div>
      <div className="reservationChips">
        {!perPhase && (
          <button
            type="button"
            aria-pressed={!selection?.range && input.scope === "project"}
            onClick={() => onRange({ scope: "project" })}
          >
            全周期
          </button>
        )}
        {phases.map((ph) => {
          const range = overheadRange(
            { ...input, scope: "phase", phaseId: ph.id },
            project,
          );
          const rate = value(ph.id);
          const pressed = perPhase
            ? rate > 0
            : !selection?.range &&
              input.scope === "phase" &&
              input.phaseId === ph.id;
          return (
            <button
              key={ph.id}
              type="button"
              aria-pressed={pressed}
              title={range.from + " 至 " + range.to}
              aria-label={(perPhase ? "切换阶段 " : "选择阶段 ") + ph.name}
              onClick={() => choose(ph.id)}
            >
              {ph.name}
              {perPhase && <b>{rate}%</b>}
            </button>
          );
        })}
      </div>
      <div className="reservationGraph">
        <div className="reservationScale">
          <span>{input.mode === "fixed" ? fmt(peak) : "100%"}</span>
          <span>{input.mode === "fixed" ? "人日" : "50%"}</span>
          <span>0</span>
        </div>
        <div
          className="reservationPlot"
          role="img"
          data-disabled={disabled}
          aria-label={
            (disabled ? "只读，" : "") +
            "逐日投入，" +
            focused +
            "，" +
            summary +
            "，超载 " +
            conflicts.length +
            " 天"
          }
          data-phases={perPhase}
          data-narrow={(right - left) / length < 0.12}
          onPointerDown={begin}
          // The new preview can shrink the dialog under the finger. The
          // pointer handler already selected the dates, so suppress the
          // synthetic mouse click that could hit a different control.
          onTouchEnd={(e) => {
            if (e.cancelable) e.preventDefault();
          }}
          onPointerLeave={() => point("")}
          onPointerMove={(e) => move(e)}
          onPointerUp={(e) => move(e, true)}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
        >
          <svg
            width="100%"
            height="100%"
            viewBox={"0 0 " + length + " 100"}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {active && (
              <rect x={left} width={right - left} height="100" fill="#dfebff" />
            )}
            {[25, 50, 75].map((y) => (
              <line
                key={y}
                x1="0"
                x2={length}
                y1={y}
                y2={y}
                stroke="#c3d1e6"
                strokeDasharray="3 4"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {finite && (
              <path d={wavePath(preview.slots, start, peak)} fill="#3873ea" />
            )}
            {finite && (
              <path d={wavePath(conflicts, start, peak)} fill="#da4652" />
            )}
            {phases.map((ph) => (
              <line
                key={ph.id}
                x1={diff(ph.date, start)}
                x2={diff(ph.date, start)}
                y1="0"
                y2="100"
                stroke="#8497b7"
                strokeDasharray="5 3"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {pending && (
              <rect
                x={diff(selection.anchor, start)}
                width="1"
                height="100"
                fill="#ffb238"
                fillOpacity=".6"
                stroke="#ae5800"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          {cursor && cursor >= start && cursor <= end && (
            <span
              className="reservationCursor"
              style={{ left: pos(diff(cursor, start) + 0.5) }}
            >
              <span
                style={{
                  transform:
                    "translateX(-" + pos(diff(cursor, start) + 0.5) + ")",
                }}
              >
                {cursor} ·{" "}
                {work(cursor, calendar) ? cursorLoad + " 人日" : "休息日"}
              </span>
            </span>
          )}
          {active && !perPhase && !disabled && !pending && (
            <>
              <span data-edge="from" style={{ left: pos(left) }} />
              <span data-edge="to" style={{ left: pos(right) }} />
            </>
          )}
        </div>
        <div className="reservationTicks">
          <span>{start}</span>
          <span>{end}</span>
        </div>
      </div>
      {!!conflicts.length && (
        <div className="red">红色标出 {conflicts.length} 个超载工作日</div>
      )}
      <div className="reservationTip" aria-live="polite">
        {disabled ? (
          "蓝色为本项投入，虚线标出阶段边界。"
        ) : pending ? (
          <>
            <span>已选 {selection.anchor}，再点另一端</span>
            <button type="button" onClick={() => select()}>
              取消选取
            </button>
          </>
        ) : perPhase ? (
          "点阶段开关投入，拖动下方滑杆调整比例。未选阶段按 0% 计算。"
        ) : (
          <span>
            点阶段跟随改期，横拖或点两次自选日期。
            {(selection?.range || input.scope === "custom") &&
              "手选日期固定不变。"}
          </span>
        )}
      </div>
    </section>
  );
}
