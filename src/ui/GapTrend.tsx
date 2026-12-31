import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChartNoAxesCombined, ChevronLeft, ChevronRight } from "lucide-react";
import { gapTrend, gapYear, type GapPeriod } from "../domain/gapTrend";
import { monthSpan } from "../domain/timeline";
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
  if (p.gap > 0)
    return (
      "总量可覆盖，仍有 " +
      p.days.length +
      " 天有缺口，请按成员、技能和日期协调。"
    );
  return "已排期任务无缺口。";
}
function allocationText(p: GapPeriod, inside: string, outside: string) {
  return [
    "全组总人力 " + months(p.capacity),
    inside + " " + months(p.booked),
    outside && outside + "占用 " + months(p.occupied),
    "空闲人力 " + months(p.idle),
  ]
    .filter(Boolean)
    .join("，");
}
function sharedCapacity(p: GapPeriod, other: string) {
  const net = fmt(p.capacity - p.groupDemand);
  const excess = fmt(
    p.groupDemand - p.demand - p.occupied - p.outsideUnassigned,
  );
  return (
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
  // A null month requests the project's full span. The initial view follows today.
  const [focus, focusOn] = useState<{
    scope?: string;
    day?: string;
    month?: string | null;
  }>();
  const choice = focus?.scope === scope ? focus : undefined;
  const month = choice?.month;
  const span = month === null ? undefined : gapYear(month ?? now);
  const year = unit === "month" ? span : undefined;
  const start = year?.from,
    end = year?.to;
  const periods = useMemo(
    () =>
      gapTrend(
        projects,
        s.data.calendar,
        unit,
        m,
        leaves,
        start && end ? { from: start, to: end } : undefined,
      ),
    [projects, s.data.calendar, unit, m, leaves, start, end],
  );
  const visible = year
    ? periods.filter((p) => p.from >= year.from && p.to <= year.to)
    : periods;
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
  const anchor = choice?.day;
  const containing = (day?: string) =>
    day && visible.find((p) => p.from <= day && p.to >= day);
  const anchored = containing(anchor);
  const selected =
    anchored ||
    (year && containing(month || now)) ||
    containing(next?.day) ||
    worst ||
    (highest?.peak ? highest : containing(now)) ||
    periods[0];
  const choose = (day: string) => {
    focusOn({
      scope,
      day,
      month: span && (day < span.from || day > span.to) ? day : month,
    });
  };
  const turnYear = (direction: -1 | 1) => {
    if (year)
      focusOn({ scope, month: monthSpan(year.from, 4 + direction * 12).first });
  };
  const nextText = next
    ? "最近缺口 " + next.day + " · " + months(next.gap)
    : highest?.peak
      ? "缺口仅涉及过往排期，请核对实际进度"
      : "";
  const inside = !scope ? "已占用" : leaves ? "分支内占用" : "本项目占用";
  const outside = !scope ? "" : leaves ? "分支外" : "其他项目";
  const shared = outside && selected ? sharedCapacity(selected, outside) : "";
  const undated = fmt(
    projects.reduce((n, project) => n + project.total.undated, 0),
  );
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
        allocationText(selected, inside, "") + "。",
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
          "，已排需求 " +
          months(selected.demand) +
          "。",
        shared,
        "全周期未排需求 " + months(undated) + "，尚未计入月度或季度需求。",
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
    periods: visible,
    year,
    today: now,
    turnYear,
    currentYear: () => focusOn({ scope }),
    wholePeriod: () =>
      focusOn({
        scope,
        month: null,
        day: anchor || selected?.peakDay || selected?.from,
      }),
    // A second press on "today" must reveal the same month after a manual scroll.
    position: choice,
    selected,
    cursor: anchored ? anchor : undefined,
    next,
    nextText,
    highest,
    worst,
    worstText,
    advice,
    inside,
    outside,
    undated,
    shared,
    choose,
    summary,
  };
}
type Trend = ReturnType<typeof useGapTrend>;

function PeriodWave({ trend }: { trend: Trend }) {
  const { periods, selected, choose, inside, outside } = trend;
  const track = useRef<HTMLDivElement>(null);
  const max = periods.reduce((n, p) => Math.max(n, p.gap), 0);
  const extent = periods.reduce((n, p) => Math.max(n, Math.abs(p.balance)), 0);
  useLayoutEffect(() => {
    const el = track.current;
    const active = el?.querySelector<HTMLButtonElement>(
      '[aria-pressed="true"]',
    );
    if (!el || !active) return;
    const reveal = () => {
      const left =
        active.getBoundingClientRect().left - el.getBoundingClientRect().left;
      const current = active.hasAttribute("aria-current");
      if (current || left < 0 || left + active.offsetWidth > el.clientWidth)
        el.scrollLeft +=
          left +
          active.offsetWidth / 2 -
          el.clientWidth * (current ? 0.375 : 0.5);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    return () => observer.disconnect();
  }, [selected, trend.position, trend.today]);
  const currentMonth = trend.unit === "month" && trend.today.slice(0, 7);
  return (
    <div
      className="trendOverview"
      data-negative={!!trend.worst}
      data-scoped={!!outside}
    >
      <div className="trendScale" aria-hidden="true">
        <b>人月</b>
        <b>全组总人力</b>
        <b className="trendIdle">空闲人力</b>
        {outside && <b>{outside === "分支外" ? "分支可用" : "项目可用"}</b>}
        <b>已排需求</b>
        <b className="trendGapAxis">
          排期缺口<small>0</small>
        </b>
        <b className="trendNetAxis">
          供需差额<small>0</small>
        </b>
      </div>
      <div
        ref={track}
        className="waveScroll"
        role="group"
        aria-label="各期人力、需求、排期缺口和供需差额（人月）"
      >
        {periods.map((p, i) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={p === selected}
            aria-current={p.key === currentMonth ? "date" : undefined}
            aria-label={
              p.key +
              (p.key === currentMonth ? " · 本月" : "") +
              " · 排期缺口 " +
              months(p.gap) +
              " · " +
              balanceText(p) +
              " · " +
              allocationText(p, inside, outside) +
              " · 可用 " +
              months(p.available) +
              " · 已排需求 " +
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
            <span className="trendPeriod">
              {p.key}
              {p.key === currentMonth && <small>本月</small>}
            </span>
            <span
              className="trendCapacity"
              title={allocationText(p, inside, outside)}
            >
              {monthValue(p.capacity)}
              <span className="trendAllocation">
                {[p.booked, p.occupied, p.idle].map((value, index) => (
                  <i
                    key={index}
                    style={{
                      width:
                        (p.capacity ? (100 * value) / p.capacity : 0) + "%",
                    }}
                  />
                ))}
              </span>
            </span>
            <span className="trendIdle">{monthValue(p.idle)}</span>
            {outside && <span>{monthValue(p.available)}</span>}
            <span className="trendDemand">{monthValue(p.demand)}</span>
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
  showUndated,
}: {
  trend: Trend;
  projects: GapProject[];
  showUndated: () => void;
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
  const chart = useRef<HTMLElement>(null);
  function locate(day: string) {
    choose(day);
    requestAnimationFrame(() => {
      const detail =
        chart.current?.querySelector<HTMLElement>('[aria-label="逐日缺口"]') ??
        chart.current?.querySelector<HTMLElement>(".trendCaption");
      detail?.focus({ preventScroll: true });
      detail?.scrollIntoView({ block: "center" });
    });
  }
  if (!p) return null;
  return (
    <section ref={chart} className="gapTrend" aria-label="缺口趋势">
      <div className="waveTools">
        <h3>
          <ChartNoAxesCombined size={18} />
          缺口趋势 <small>（人月）</small>
        </h3>
        <button
          type="button"
          className="trendUndated"
          onClick={showUndated}
          disabled={!trend.undated}
        >
          全周期未排需求 {months(trend.undated)}
          {trend.undated > 0 && " ›"}
        </button>
        {unit === "month" && (
          <div className="trendYears" role="group" aria-label="趋势范围">
            {trend.year && (
              <button
                type="button"
                onClick={() => trend.turnYear(-1)}
                aria-label="上一年"
                disabled={trend.year.from === "2000-01-01"}
              >
                <ChevronLeft size={14} />
                上一年
              </button>
            )}
            <button type="button" onClick={trend.currentYear}>
              回到本月
            </button>
            {trend.year && (
              <button
                type="button"
                onClick={() => trend.turnYear(1)}
                aria-label="下一年"
                disabled={trend.year.to === "2099-12-31"}
              >
                下一年
                <ChevronRight size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={trend.wholePeriod}
              aria-pressed={!trend.year}
            >
              全周期
            </button>
          </div>
        )}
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
      {(highest.peak > 0 || worst) && (
        <div className="trendLinks">
          {worst && (
            <button
              type="button"
              className="trendWorst"
              onClick={() => locate(worst.peakDay || worst.from)}
            >
              {trend.worstText}
            </button>
          )}
          {next ? (
            <button type="button" onClick={() => locate(next.day)}>
              {nextText}
            </button>
          ) : (
            nextText && <small>{nextText}</small>
          )}
          {highest.peak > 0 && (
            <button type="button" onClick={() => locate(highest.peakDay)}>
              全周期单日峰值 {peak(highest)}
            </button>
          )}
        </div>
      )}
      <div className="trendHighlights">
        <span>
          <i className="trendBooked" />
          {trend.inside}
        </span>
        {trend.outside && (
          <span>
            <i className="trendOutside" />
            {trend.outside}占用
          </span>
        )}
        <span>
          <i className="trendFree" />
          空闲人力
        </span>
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
      <div className="trendCaption" tabIndex={-1} aria-live="polite">
        <strong>
          {p.key} · {trend.advice}
        </strong>
        <div className="trendFigures">
          <div>
            <b>全组总人力 {months(p.capacity)}</b>
            <span>
              {trend.inside} {months(p.booked)} · 空闲人力 {months(p.idle)}
            </span>
          </div>
          <div>
            <b>排期缺口 {months(p.gap)}</b>
            <span>
              超载 {months(p.conflict)} · 未指派 {months(p.unassigned)}
            </span>
          </div>
          <div>
            <b data-direction={Math.sign(p.balance)}>{balanceText(p)}</b>
            <span>
              可用 {months(p.available)} · 已排需求 {months(p.demand)}
            </span>
          </div>
        </div>
        {trend.shared && <small>{trend.shared}</small>}
      </div>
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
        本期 {p.workdays} 个工作日 · 21.75 人日折算 1
        人月。空闲人力是全组按人按天扣完已指派工作后的余量。 供需差额 = 可用人力
        − 已排需求，含已排期未指派的工作。未排需求尚无日期，仅计入全周期。
        {p.peak > 0 && "滑动逐日波形可核对具体日期。"}
      </small>
    </section>
  );
}
