import { useEffect, useMemo, useRef, useState } from "react";
import { ChartNoAxesCombined } from "lucide-react";
import { gapTrend, type GapPeriod } from "../domain/gapTrend";
import type { GapProject } from "../domain/gapReport";
import { GapCards } from "./GapCards";
import { add, diff, fmt, md } from "../domain/plan";
import { monthValue, usePlan } from "./common";
import { WavePlot } from "./MonthlyWave";
import "./GapTrend.css";

const units = { month: "月度", quarter: "季度" };
type Unit = keyof typeof units;
const months = (days: number) => monthValue(days) + " 人月";
function signed(days: number) {
  if (!days) return "0";
  // A deficit of 0.01 person-day must keep its sign and never read as zero.
  const magnitude = monthValue(Math.abs(days));
  return (
    (days > 0 ? "+" : "−") +
    (magnitude.startsWith("<")
      ? (Math.abs(days) / 21.75).toFixed(4)
      : magnitude)
  );
}
function peak(p: GapPeriod) {
  return p.peakDay + " · " + months(p.peak);
}
function balanceText(p: GapPeriod) {
  return (
    "供需差额 " +
    signed(p.balance) +
    " 人月" +
    (p.balance < 0 ? "（不足）" : p.balance > 0 ? "（富余）" : "（平衡）")
  );
}
function guidance(p: GapPeriod, now: string) {
  if (p.to < now && p.balance < 0) return "历史供需不足，请结合实际投入复盘。";
  if (p.to < now && p.gap) return "历史排期存在缺口，请核对实际进度。";
  if (p.balance < 0 && !p.gap)
    return "总量不足，当前无排期缺口，请核对已完成工作的占用。";
  if (p.balance < 0) return "总量不足，建议评估增援或调整交期。";
  if (p.capacity < p.groupDemand)
    return "当前范围可覆盖，全组仍有不足，请先确认共享人力。";
  if (p.gap > 0) return "总量可覆盖，优先按技能和日期协调排期。";
  return "已排期任务无缺口。";
}
function sharedCapacity(p: GapPeriod, branch: boolean) {
  const other = branch ? "分支外" : "其他项目";
  const net = fmt(p.capacity - p.groupDemand);
  const excess = fmt(
    p.groupDemand - p.demand - p.occupied - p.outsideUnassigned,
  );
  return (
    "全组可用 " +
    months(p.capacity) +
    "，" +
    other +
    "占用 " +
    months(p.occupied) +
    "。" +
    (p.outsideUnassigned
      ? other + "另有 " + months(p.outsideUnassigned) + " 未指派，尚未占用。"
      : "") +
    (excess > 0
      ? other + "另有 " + months(excess) + " 超出个人可用量，已计入全组需求。"
      : "") +
    "全组供需差额 " +
    signed(net) +
    " 人月。余量由全组共享，不可跨项目相加。"
  );
}

export function useGapTrend(
  projects: GapProject[],
  scope?: string,
  leaves?: ReadonlySet<string>,
) {
  const { s, m, day: now } = usePlan();
  const [unit, switchUnit] = useState<Unit>("month");
  const [focus, focusOn] = useState<{ scope?: string; day: string }>();
  const periods = useMemo(
    () => gapTrend(projects, s.data.calendar, unit, m, leaves),
    [projects, s.data.calendar, unit, m, leaves],
  );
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
  const worst = periods.reduce<GapPeriod | undefined>(
    (best, p) => (p.balance < (best?.balance ?? 0) ? p : best),
    undefined,
  );
  const anchor = focus?.scope === scope ? focus?.day : undefined;
  const containing = (day?: string) =>
    day && periods.find((p) => p.from <= day && p.to >= day);
  const anchored = containing(anchor);
  const selected =
    anchored ||
    containing(next?.day) ||
    worst ||
    (highest?.peak ? highest : containing(now)) ||
    periods[0];
  const choose = (day: string) => focusOn({ scope, day });
  const nextText = next
    ? "最近缺口 " + next.day + " · " + months(next.gap)
    : highest?.peak
      ? "缺口仅涉及过往排期，请核对实际进度"
      : "";
  const shared = scope && selected ? sharedCapacity(selected, !!leaves) : "";
  const worstText = worst
    ? "人力最紧张 " +
      worst.key +
      (worst.to < now ? "（历史）" : "") +
      " · 不足 " +
      months(-worst.balance)
    : "";
  const advice = selected ? guidance(selected, now) : "";
  const summary = selected
    ? [
        "缺口趋势 · " + selected.key + " · " + advice,
        "排期缺口 " +
          months(selected.gap) +
          "（未指派 " +
          months(selected.unassigned) +
          "，超载 " +
          months(selected.conflict) +
          "）。",
        balanceText(selected) +
          "，可用 " +
          months(selected.available) +
          "，需求 " +
          months(selected.demand) +
          "。",
        shared,
        worstText,
        nextText,
        selected.peak
          ? "单日峰值 " +
            peak(selected) +
            "，共 " +
            selected.days.length +
            " 天有缺口。"
          : "",
        highest?.peak && highest !== selected
          ? "全周期单日峰值 " + peak(highest) + "。"
          : "",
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
    worst,
    worstText,
    advice,
    shared,
    choose,
    summary,
  };
}
type Trend = ReturnType<typeof useGapTrend>;

function PeriodWave({ trend }: { trend: Trend }) {
  const { periods, selected, choose } = trend;
  const track = useRef<HTMLDivElement>(null);
  const max = periods.reduce((n, p) => Math.max(n, p.gap), 0);
  const extent = periods.reduce((n, p) => Math.max(n, Math.abs(p.balance)), 0);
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
  return (
    <div className="trendOverview" data-negative={!!trend.worst}>
      <div className="trendScale" aria-hidden="true">
        <b>排期缺口</b>
        <span>0</span>
        <b>供需差额</b>
        <span>0</span>
      </div>
      <div
        ref={track}
        className="waveScroll"
        role="group"
        aria-label="各期排期缺口和供需差额（人月）"
      >
        {periods.map((p, i) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={p === selected}
            aria-label={
              p.key +
              " · 排期缺口 " +
              months(p.gap) +
              " · " +
              balanceText(p) +
              " · 可用 " +
              months(p.available) +
              " · 需求 " +
              months(p.demand)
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
            <WavePlot max={max} amount={monthValue(p.gap)} value={p.gap}>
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
            <span className="trendPeriod">{p.key}</span>
            <span className="trendNet" data-direction={Math.sign(p.balance)}>
              <span
                style={{
                  height: extent
                    ? ((trend.worst ? 50 : 100) * Math.abs(p.balance)) /
                        extent +
                      "%"
                    : 0,
                }}
              >
                <b>{signed(p.balance)}</b>
              </span>
            </span>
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
        months(point.gap) +
        "（超载 " +
        months(point.conflict) +
        " · 未指派 " +
        months(point.unassigned) +
        "）"
      : " · 已排期任务无缺口");
  const length = diff(p.to, p.from) + 1;
  return (
    <div className="trendDaily">
      <div className="trendAxis">
        <small>{months(p.peak)}</small>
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
              <GapCards
                months
                lines={visible}
                key={onlyDay ? day : period.key}
              />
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
    worst,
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
          缺口趋势 <small>（人月）</small>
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
      <div className="trendHighlights">
        <span>
          <i className="over" />
          已分配超载
        </span>
        <span>
          <i className="trendPending" />
          已排期未指派
        </span>
        <span>
          <i className="trendSurplus" />+ 富余
        </span>
        <span>
          <i className="trendDeficit" />− 不足
        </span>
      </div>
      <PeriodWave trend={trend} />
      <div className="trendCaption" aria-live="polite">
        <strong>
          {p.key} · {trend.advice}
        </strong>
        <div className="trendFigures">
          <div>
            <b>排期缺口 {months(p.gap)}</b>
            <span>
              超载 {months(p.conflict)} · 未指派 {months(p.unassigned)}
            </span>
          </div>
          <div>
            <b data-direction={Math.sign(p.balance)}>{balanceText(p)}</b>
            <span>
              可用 {months(p.available)} · 需求 {months(p.demand)}
            </span>
          </div>
        </div>
        {trend.shared && <small>{trend.shared}</small>}
      </div>
      {(highest.peak > 0 || worst) && (
        <div className="trendLinks">
          {worst && (
            <button
              type="button"
              className="trendWorst"
              onClick={() => choose(worst.peakDay || worst.from)}
            >
              {trend.worstText}
            </button>
          )}
          {next ? (
            <button type="button" onClick={() => choose(next.day)}>
              {nextText}
            </button>
          ) : (
            nextText && <small>{nextText}</small>
          )}
          {highest.peak > 0 && (
            <button type="button" onClick={() => choose(highest.peakDay)}>
              全周期单日峰值 {peak(highest)}
            </button>
          )}
        </div>
      )}
      {p.peak > 0 && (
        <>
          <DailyWave trend={trend} />
          <Sources
            key={JSON.stringify([
              projects.length,
              projects[0].project.id,
              p.key,
            ])}
            period={p}
            day={trend.cursor || p.peakDay}
          />
        </>
      )}
      <small>
        本期 {p.workdays} 个工作日 · 供需差额 = 可用人力 − 已排期需求。按 21.75
        人日折算 1 人月，未排期需求另计。
        {p.peak > 0 && "滑动逐日波形可核对具体日期。"}
      </small>
    </section>
  );
}
