import { useEffect, useMemo, useRef, useState } from "react";
import { ChartNoAxesCombined } from "lucide-react";
import { gapTrend, type GapPeriod } from "../domain/gapTrend";
import type { GapProject } from "../domain/gapReport";
import { GapCards } from "./GapCards";
import { add, diff, md, type Calendar } from "../domain/plan";
import { today } from "../runtime";
import { WavePlot } from "./MonthlyWave";
import "./GapTrend.css";

const units = { month: "月度", quarter: "季度" };
type Unit = keyof typeof units;
function average(n: number | null) {
  if (n === null) return "—";
  return n > 0 && n < 0.001 ? "<0.001" : String(Number(n.toFixed(3)));
}
function peak(p: GapPeriod) {
  return p.peakDay + " · " + p.peak + " 人";
}

export function useGapTrend(
  projects: GapProject[],
  calendar: Calendar,
  scope?: string,
) {
  const [unit, switchUnit] = useState<Unit>("month");
  const [focus, focusOn] = useState<{ scope?: string; day: string }>();
  const periods = useMemo(
    () => gapTrend(projects, calendar, unit),
    [projects, calendar, unit],
  );
  const now = today();
  const next = useMemo(() => {
    for (const period of periods) {
      if (period.to < now) continue;
      const d = period.days.find((d) => d.day >= now);
      if (d) return d;
    }
  }, [periods, now]);
  const highest = periods.reduce(
    (best, p) => (p.peak > best.peak ? p : best),
    periods[0],
  );
  const anchor = focus?.scope === scope ? focus?.day : undefined;
  const containing = (day?: string) =>
    day && periods.find((p) => p.from <= day && p.to >= day);
  const anchored = containing(anchor);
  const selected =
    anchored ||
    containing(next?.day) ||
    (highest?.peak ? highest : containing(now)) ||
    periods[0];
  const choose = (day: string) => focusOn({ scope, day });
  const nextText = next
    ? "最近缺口 " + next.day + " · " + next.gap + " 人"
    : highest?.peak
      ? "缺口仅涉及过往排期，请核对实际进度"
      : "";
  const summary = selected
    ? [
        nextText,
        "缺口趋势 · " +
          selected.key +
          (selected.gap
            ? " 缺口 " +
              selected.gap +
              " 人日（未指派 " +
              selected.unassigned +
              " 人日，超载 " +
              selected.conflict +
              " 人日），工作日平均 " +
              average(selected.average) +
              " 人，单日峰值 " +
              peak(selected) +
              "，共 " +
              selected.days.length +
              " 天有缺口。"
            : " 已排期任务无缺口。"),
        highest?.peak && highest !== selected
          ? "全周期单日峰值 " + peak(highest) + "。"
          : "",
        "人数为全职等效量，未指派需求可先核对组内余量。",
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  return {
    unit,
    switchUnit,
    periods,
    selected,
    cursor: anchored ? anchor : undefined,
    next,
    nextText,
    highest,
    choose,
    summary,
  };
}
type Trend = ReturnType<typeof useGapTrend>;

function PeriodWave({ trend }: { trend: Trend }) {
  const { periods, selected, choose } = trend;
  const track = useRef<HTMLDivElement>(null);
  const max = periods.reduce((n, p) => Math.max(n, p.average ?? 0), 0);
  useEffect(() => {
    const el = track.current;
    const active = el?.querySelector<HTMLButtonElement>(
      '[aria-pressed="true"]',
    );
    if (!el || !active) return;
    const left =
      active.getBoundingClientRect().left - el.getBoundingClientRect().left;
    if (left < 0 || left + active.offsetWidth > el.clientWidth)
      el.scrollLeft += left + (active.offsetWidth - el.clientWidth) / 2;
  }, [selected, trend.cursor]);
  if (periods.length < 2) return null;
  return (
    <div className="trendOverview">
      <small>
        平均缺口（人） ·{" "}
        {trend.highest.peak
          ? "选择时段查看逐日波形"
          : "全周期内已排期任务无缺口"}
      </small>
      <div
        ref={track}
        className="waveScroll"
        role="group"
        aria-label="各期平均缺口"
      >
        {periods.map((p, i) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={p === selected}
            aria-label={
              p.key +
              " · 平均 " +
              average(p.average) +
              " 人 · 缺口 " +
              p.gap +
              " 人日 · 单日峰值 " +
              p.peak +
              " 人"
            }
            onClick={() => choose(p.peakDay || p.from)}
            onKeyDown={(e) => {
              const idx =
                e.key === "ArrowLeft"
                  ? i - 1
                  : e.key === "ArrowRight"
                    ? i + 1
                    : e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? periods.length - 1
                        : null;
              if (idx === null) return;
              e.preventDefault();
              const target = periods[idx];
              if (target) {
                choose(target.peakDay || target.from);
                track.current
                  ?.querySelectorAll("button")
                  [idx]?.focus({ preventScroll: true });
              }
            }}
          >
            <WavePlot
              max={max}
              amount={average(p.average)}
              value={p.average ?? 0}
            >
              {p.conflict > 0 && (
                <span
                  className="over"
                  style={{ height: (100 * p.conflict) / p.gap + "%" }}
                />
              )}
              {p.unassigned > 0 && (
                <span
                  className="trendPending"
                  style={{ height: (100 * p.unassigned) / p.gap + "%" }}
                />
              )}
            </WavePlot>
            {p.key}
            <small>峰值 {p.peak} 人</small>
          </button>
        ))}
      </div>
    </div>
  );
}

// Draw actual daily steps without smoothing away isolated peaks or days off.
function DailyWave({ trend }: { trend: Trend }) {
  const { selected: p, choose } = trend;
  const day = trend.cursor || p.peakDay;
  const point = p.days.find((d) => d.day === day);
  const offset = diff(day, p.from);
  const readout =
    day +
    (point
      ? " · 缺口 " +
        point.gap +
        " 人（超载 " +
        point.conflict +
        " · 未指派 " +
        point.unassigned +
        "）"
      : " · 已排期任务无缺口");
  const length = diff(p.to, p.from) + 1;
  return (
    <div className="trendDaily">
      <div className="trendAxis">
        <small>{p.peak} 人</small>
        <small>0</small>
      </div>
      <div className="trendPlot">
        {p.days.map((d) => (
          <span
            key={d.day}
            className="trendStep"
            style={{
              left: (100 * diff(d.day, p.from)) / length + "%",
              width: 100 / length + "%",
              height: (100 * d.gap) / p.peak + "%",
            }}
          >
            <i
              className="trendPending"
              style={{ height: (100 * d.unassigned) / d.gap + "%" }}
            />
            <i
              className="over"
              style={{ height: (100 * d.conflict) / d.gap + "%" }}
            />
          </span>
        ))}
        <span
          className="trendCursor"
          style={{ left: ((offset + 0.5) * 100) / length + "%" }}
        />
        <input
          type="range"
          min={0}
          max={length - 1}
          step={1}
          value={offset}
          aria-label="逐日缺口"
          aria-valuetext={readout}
          onChange={(e) => choose(add(p.from, e.target.valueAsNumber))}
        />
      </div>
      <small className="trendTicks">
        <span>{md(p.from)}</span>
        <span>{md(add(p.from, Math.floor(length / 3)))}</span>
        <span>{md(add(p.from, Math.floor((length * 2) / 3)))}</span>
        <span>{md(p.to)}</span>
      </small>
      <small className="trendReadout">{readout}</small>
    </div>
  );
}

function Sources({ period, day }: { period: GapPeriod; day: string }) {
  const [open, toggle] = useState(false);
  const [onlyDay, focusDay] = useState(false);
  const lines = useMemo(
    () => (open ? period.days.flatMap((d) => d.lines) : []),
    [period, open],
  );
  const visible = onlyDay
    ? (period.days.find((d) => d.day === day)?.lines ?? [])
    : lines;
  return (
    <details
      className="trendSources"
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>查看本期缺口来源 · {period.days.length} 天有缺口</summary>
      {open && (
        <>
          <div className="trendMode">
            <strong>{onlyDay ? day : period.key}</strong>
            <button
              type="button"
              className="plain blue"
              onClick={() => focusDay(!onlyDay)}
            >
              {onlyDay ? "查看本期全部" : "仅看选中日"}
            </button>
          </div>
          <div className="trendDays">
            {visible.length ? (
              <GapCards lines={visible} key={onlyDay ? day : period.key} />
            ) : (
              <p>所选日期无缺口。</p>
            )}
          </div>
        </>
      )}
    </details>
  );
}

export function GapTrend({
  trend,
  projects,
}: {
  trend: Trend;
  projects: GapProject[];
}) {
  const {
    unit,
    switchUnit,
    selected: p,
    highest,
    next,
    nextText,
    choose,
  } = trend;
  if (!p) return null;
  return (
    <section className="gapTrend" aria-label="缺口趋势">
      <div className="waveTools">
        <h3>
          <ChartNoAxesCombined size={18} />
          缺口趋势
        </h3>
        <div className="segments" role="group" aria-label="趋势周期">
          {(Object.keys(units) as Unit[]).map((k) => (
            <button
              key={k}
              type="button"
              className={unit === k ? "on" : ""}
              aria-pressed={unit === k}
              onClick={() => switchUnit(k)}
            >
              {units[k]}
            </button>
          ))}
        </div>
      </div>
      {highest.peak > 0 && (
        <div className="trendHighlights">
          {next ? (
            <button type="button" onClick={() => choose(next.day)}>
              {nextText}
            </button>
          ) : (
            <small>{nextText}</small>
          )}
          <button type="button" onClick={() => choose(highest.peakDay)}>
            全周期单日峰值 {peak(highest)}
          </button>
          <small>
            <i className="over" />
            已分配超载 <i className="trendPending" />
            已排期未指派
          </small>
        </div>
      )}
      <PeriodWave trend={trend} />
      <div className="trendCaption" aria-live="polite">
        <div>
          <strong>
            {p.key} · {p.gap ? "缺口 " + p.gap + " 人日" : "已排期任务无缺口"}
          </strong>
          <span>
            平均{" "}
            <b>
              {average(p.average)}
              {p.average === null ? "" : " 人"}
            </b>{" "}
            · {p.workdays} 个工作日
          </span>
          {p.peak > 0 && (
            <span>
              单日峰值 <b>{peak(p)}</b>
            </span>
          )}
          {p.peak > 0 && (
            <small>
              超载 {p.conflict} 人日 · 未指派 {p.unassigned} 人日
            </small>
          )}
        </div>
        {p.peak > 0 && <DailyWave trend={trend} />}
      </div>
      {p.peak > 0 && (
        <Sources
          key={JSON.stringify([projects.length, projects[0].project.id, p.key])}
          period={p}
          day={trend.cursor || p.peakDay}
        />
      )}
      <small>
        {p.peak > 0 ? "在逐日波形图上点击或滑动可查看对应日期。" : ""}
        平均缺口按当{unit === "month" ? "月" : "季度"}
        的全部工作日折算。人数为全职等效量，未指派需求可先核对组内余量。
      </small>
    </section>
  );
}
