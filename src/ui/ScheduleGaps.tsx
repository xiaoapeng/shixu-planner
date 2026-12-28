import React, { useCallback, useMemo, useState } from "react";
import { ChevronsLeftRight, ChevronsRightLeft } from "lucide-react";
import { diff, md, type Item } from "../domain/plan";
import { dateWindow, type Span } from "../domain/timeline";
import { scheduleGaps } from "../domain/scheduleGaps";
import type { ProjectBaseline } from "../domain/baselines";
import { usePlan } from "./common";
import "./ScheduleGaps.css";

type Gap = { first: string; last: string };

export function useScheduleGaps(
  { first, count }: Span,
  items: Map<string, Item>,
  baseline?: ProjectBaseline,
) {
  const { s, p, showRest, notify } = usePlan();
  const calendar = showRest ? null : s.data.calendar;
  // null is the normal scale. Open individual breaks without expanding the rest.
  const [opened, setOpened] = useState<Gap[] | null>(null);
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
    return scheduleGaps(
      raw.dates,
      [...items.values()].filter((i) => i.project.id === p.id),
      p.phases,
      p.marks,
      pins,
    );
  }, [raw, items, p, baseline]);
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
          ? "折叠空档 · 根据可见日期范围和空档分布自动选择"
          : "展开全部空档"
      }
      onClick={() => {
        if (opened === null && !findGaps().length)
          return notify("当前范围没有适合折叠的连续空档");
        setOpened(opened === null ? [] : null);
      }}
    >
      {opened === null ? <ChevronsRightLeft /> : <ChevronsLeftRight />}
      <span className="mobileOnly">{label}</span>
    </button>
  );
  return { win, gaps, reveal, toggle };
}

export function GapButton({
  gap,
  left,
  width,
  reveal,
}: {
  gap: Gap;
  left: number;
  width: number;
  reveal: (gap: Gap) => void;
}) {
  const days = diff(gap.last, gap.first) + 1;
  const hint =
    "展开空档 " + gap.first + " 至 " + gap.last + " · " + days + " 个自然日";
  return (
    <button
      type="button"
      className="gapToggle"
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
      <ChevronsLeftRight size={16} />
      {width >= 15 && (
        <span
          className={
            width < 15 + String(days).length * 7 ? "verticalDays" : undefined
          }
        >
          {width >= 75 && "空档 "}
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
