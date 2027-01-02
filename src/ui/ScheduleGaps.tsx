import React, { useCallback, useMemo, useState } from "react";
import {
  ChevronsLeftRight,
  ChevronsRightLeft,
  MoveHorizontal,
} from "lucide-react";
import { diff, md, type Item } from "../domain/plan";
import { dateWindow, type Span } from "../domain/timeline";
import { scheduleGaps, type ScheduleGap as Gap } from "../domain/scheduleGaps";
import type { ProjectBaseline } from "../domain/baselines";
import { usePlan } from "./common";
import "./ScheduleGaps.css";

export function useScheduleGaps(
  { first, count }: Span,
  items: Map<string, Item>,
  now: string,
  baseline?: ProjectBaseline,
  initialOpened: Gap[] | null = null,
) {
  const { s, p, m, showRest, notify } = usePlan();
  const calendar = showRest ? null : s.data.calendar;
  // null is the normal scale. Open individual breaks without expanding the rest.
  const [opened, setOpened] = useState(initialOpened);
  const raw = useMemo(
    () => dateWindow({ first, count }, calendar),
    [first, count, calendar],
  );
  // Normal panning should not scan the project's entire schedule.
  const findGaps = useCallback(() => {
    const pins = Object.values(baseline?.nodes ?? {}).flatMap((n) => [
      n.due,
      n.release,
    ]);
    if (p.phases.length) pins.push(p.to);
    const projectItems = [...items.values()].filter(
      (i) => i.project.id === p.id,
    );
    for (const item of projectItems) {
      // Include conflicts caused by work in a different project.
      for (const cell of m.errors.get(item.task.id) ?? []) pins.push(cell.day);
      if (item.start && item.start <= now && now <= item.end) pins.push(now);
    }
    return scheduleGaps(raw.dates, projectItems, p.phases, p.marks, pins);
  }, [raw, items, p, baseline, m.errors, now]);
  const gaps = useMemo(
    () =>
      opened === null
        ? []
        : findGaps().filter(
            (gap) =>
              !opened.some(
                (part) => part.first <= gap.last && part.last >= gap.first,
              ),
          ),
    [findGaps, opened],
  );
  const win = useMemo(
    () => (gaps.length ? dateWindow({ first, count }, calendar, gaps) : raw),
    [raw, calendar, first, count, gaps],
  );
  const continuations = useMemo(() => {
    const byTask = new Map<string, Gap[]>();
    for (const gap of gaps) {
      if (!gap.taskId) continue;
      const parts = byTask.get(gap.taskId) ?? [];
      parts.push(gap);
      byTask.set(gap.taskId, parts);
    }
    return byTask;
  }, [gaps]);
  function reveal(gap: Gap) {
    setOpened(gaps.length === 1 ? null : [...(opened ?? []), gap]);
  }
  const label = opened === null ? "折叠空档" : "展开全部";
  const toggle = (
    <button
      type="button"
      className="icon gapSwitch"
      aria-label={label}
      aria-pressed={opened !== null}
      title={
        opened === null
          ? "折叠空档和单项持续的长时段 · 保留头尾和重要日期"
          : "展开全部空档"
      }
      onClick={() => {
        if (opened === null && !findGaps().length)
          return notify("当前范围没有适合折叠的空档或持续时段");
        setOpened(opened === null ? [] : null);
      }}
    >
      {opened === null ? <ChevronsRightLeft /> : <ChevronsLeftRight />}
      <span className="mobileOnly">{label}</span>
    </button>
  );
  return { win, opened, gaps, continuations, reveal, toggle };
}

export function GapButton({
  gap,
  taskName,
  left,
  width,
  reveal,
}: {
  gap: Gap;
  taskName?: string;
  left: number;
  width: number;
  reveal: (gap: Gap) => void;
}) {
  const days = diff(gap.last, gap.first) + 1;
  const label = gap.taskId ? "持续" : "空档";
  const hint =
    "展开" +
    label +
    " " +
    gap.first +
    " 至 " +
    gap.last +
    " · " +
    days +
    " 个自然日" +
    (taskName ? " · " + taskName + " 持续排期" : "");
  return (
    <button
      type="button"
      className={"gapToggle" + (gap.taskId ? " continuing" : "")}
      title={hint}
      aria-label={hint}
      style={{ left: "calc(var(--side) + " + left + "px)", width }}
      onClick={(event) => {
        if (!event.detail)
          event.currentTarget.parentElement
            ?.querySelector<HTMLElement>(".timeRuler")
            ?.focus({ preventScroll: true });
        reveal(gap);
      }}
    >
      {gap.taskId ? (
        <MoveHorizontal size={16} />
      ) : (
        <ChevronsLeftRight size={16} />
      )}
      {width >= 15 && (
        <span
          className={
            width < 15 + String(days).length * 7 ? "verticalDays" : undefined
          }
        >
          {width >= 65 && label + " "}
          {days}天
        </span>
      )}
      {width >= 80 && (
        <small>
          {md(gap.first)} – {md(gap.last)}
        </small>
      )}
    </button>
  );
}
