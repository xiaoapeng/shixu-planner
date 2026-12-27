import React, { useState } from "react";
import { monthValue } from "./common";
import { fmt } from "../domain/plan";
import {
  monthlySeries,
  type Grouping,
  type ResourceReport,
} from "../domain/resourceReport";

const groups = { type: "类型", role: "角色", member: "成员" };
const units = ["人日", "人月", "月均人数"] as const;
type Unit = (typeof units)[number];
const colors = [
  "#3971e6",
  "#0d998f",
  "#8759cb",
  "#df8d27",
  "#dc6684",
  "#568397",
  "#678b3c",
  "#6560af",
];

function volume(days: number, workdays: number, unit: Unit) {
  if (unit === "人月") return days / 21.75;
  if (unit === "月均人数") return workdays ? days / workdays : 0;
  return days;
}
function label(days: number, workdays: number, unit: Unit) {
  if (unit === "月均人数" && !workdays) return "—";
  if (unit === "人月") return monthValue(days);
  const n = volume(days, workdays, unit);
  return n > 0 && n < 0.001 ? "<0.001" : Number(n.toFixed(3));
}

export function WavePlot({
  amount,
  value,
  max,
  children,
}: {
  amount: string | number;
  value: number;
  max: number;
  children: React.ReactNode;
}) {
  return (
    <span className="monthlyPlot">
      <b>{amount}</b>
      <span
        className="waveStack"
        style={{ height: max ? (100 * value) / max + "%" : "0" }}
      >
        {children}
      </span>
    </span>
  );
}

export function MonthlyWave({ report }: { report: ResourceReport }) {
  const { months, states } = report;
  const [group, setGroup] = useState<Grouping>("type");
  const [unit, setUnit] = useState<Unit>("人日");
  const [key, select] = useState("");
  const series = monthlySeries(months, group);
  const selected =
    months.find((month) => month.key === key) ??
    months.find((month) => month.days) ??
    months[0];
  const max = months.reduce(
    (max, m) => Math.max(max, volume(m.days, m.workdays, unit)),
    0,
  );
  const palette = new Map(
    series.map(({ id }, index) => [id, colors[index % colors.length]]),
  );
  return (
    <div className="monthlyWave">
      <div className="waveTools">
        <div className="segments" role="group" aria-label="波形分组">
          {(Object.keys(groups) as Grouping[]).map((k) => (
            <button
              key={k}
              className={group === k ? "on" : ""}
              aria-pressed={group === k}
              onClick={() => setGroup(k)}
            >
              按{groups[k]}
            </button>
          ))}
        </div>
        <div className="segments" role="group" aria-label="波形单位">
          {units.map((k) => (
            <button
              key={k}
              className={unit === k ? "on" : ""}
              aria-pressed={unit === k}
              onClick={() => setUnit(k)}
            >
              {k}
            </button>
          ))}
        </div>
      </div>
      <p>
        含待分配需求 · 未排期 {fmt(states[1].days + states[3].days)} 人日另计
        {unit === "月均人数" &&
          "。月均人数按当月需求人日数除以当月工作日数计算。"}
      </p>
      <div
        className="waveScroll"
        role="group"
        aria-label={"月度需求 · " + unit}
      >
        {months.map((month) => {
          const value = volume(month.days, month.workdays, unit);
          const amount = label(month.days, month.workdays, unit);
          const buckets = month[group];
          return (
            <button
              key={month.key}
              aria-label={month.key + " · " + amount + " " + unit}
              aria-pressed={selected === month}
              onClick={() => select(month.key)}
            >
              <WavePlot amount={amount} value={value} max={max}>
                {series.map(({ id, label }) => {
                  const days = buckets.get(id)?.days;
                  return days ? (
                    <span
                      key={id}
                      title={label + " · " + days + " 人日"}
                      style={{
                        background: palette.get(id),
                        height: (days / month.days) * 100 + "%",
                      }}
                    />
                  ) : null;
                })}
              </WavePlot>
              {month.key}
            </button>
          );
        })}
      </div>
      <div className="waveCaption" aria-live="polite">
        <strong>
          {selected.key} · {selected.workdays} 个工作日
        </strong>
        <span>
          需求 {selected.days} 人日（{monthValue(selected.days)} 人月） · 月均{" "}
          {label(selected.days, selected.workdays, "月均人数")} 人
        </span>
        <span>其中待分配 {selected.unassigned} 人日</span>
      </div>
      <div className="waveDetails">
        {series
          .filter((row) => selected[group].has(row.id))
          .map(({ id, label: name }) => {
            const days = selected[group].get(id)!.days;
            return (
              <div key={id}>
                <span>
                  <i style={{ background: palette.get(id) }} />
                  {name}
                </span>
                <strong>
                  {label(days, selected.workdays, unit)}{" "}
                  {unit === "月均人数" ? "人" : unit}
                </strong>
              </div>
            );
          })}
        {!selected.days && <small>该月无已排期需求</small>}
      </div>
    </div>
  );
}
