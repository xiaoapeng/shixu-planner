import { projectBaseline, baselineNode } from "../domain/baselines";
import { useState } from "react";
import { ArrowRight, Check, ChevronLeft, ChevronRight } from "lucide-react";
import {
  add,
  fmt,
  forecastDue,
  MAX_WORKDAYS,
  md,
  schedule,
  workdayDelta,
  workingDays,
  type Task,
} from "../domain/plan";
import { varianceLabel } from "../domain/timeline";
import { Select, usePlan } from "./common";
import {
  defaultDelivery,
  initialRepairs,
  deliveryWarning,
  repairBalance,
  type Delivery,
} from "./deliveryDraft";
import "./DualDelivery.css";

type Props = {
  task: Task;
  plan: ReturnType<typeof schedule>;
  update: (task: Task) => void;
  can: boolean;
};

export function DeliveryChoice({
  task,
  update,
  previous,
}: {
  task: Task;
  update: Props["update"];
  previous?: Delivery;
}) {
  const { s } = usePlan();
  const d = task.delivery;
  const [last, setLast] = useState<{ revision: number; value: Delivery }>();
  return (
    <div className="dualChoice">
      <label>
        交付模式
        <Select
          disabled={!!d?.actual}
          value={d ? "dual" : "single"}
          onChange={(e) => {
            if (d) setLast({ revision: s.revision, value: d });
            update({
              ...task,
              delivery:
                e.target.value === "dual"
                  ? last?.revision === s.revision
                    ? last.value
                    : defaultDelivery(task.days)
                  : undefined,
            });
          }}
        >
          <option value="single">单阶段交付</option>
          <option value="dual">双阶段交付 · 开发准出与完整交付</option>
        </Select>
      </label>
      {previous && !d && (
        <p className="modeWarning">
          保存后将改为单阶段交付，移除当前修复设置。总工作量和历史快照保持不变。
        </p>
      )}
    </div>
  );
}

export function GateSummary({
  task,
  plan,
}: {
  task: Task;
  plan: Props["plan"];
}) {
  const { s, p } = usePlan();
  const source = projectBaseline(s, p);
  const entry = baselineNode(source, task.id);
  const d = task.delivery!;
  return (
    <div className="dualGates" aria-live="polite">
      {(
        [
          [
            "开发准出",
            { actual: d.actual, baseline: entry?.release },
            plan.release,
          ],
          [
            "完整交付",
            { actual: task.actual, baseline: entry?.due },
            forecastDue(task, plan.end),
          ],
        ] as const
      ).map(([name, gate, date], i) => {
        const { actual = "", baseline = "" } = gate;
        const due = actual || date;
        const delta =
          due && baseline
            ? workdayDelta(baseline, due, source?.calendar ?? s.data.calendar)
            : null;
        return (
          <div key={name}>
            {i === 1 && <ArrowRight aria-hidden="true" size={15} />}
            <span>
              {name} · {actual ? "实际" : "预计"}
            </span>
            <strong>
              {actual && <Check size={14} />} {due || "待排期"}
            </strong>
            {source && entry && !baseline && (
              <small>
                {entry.relation === "added" ? "基线后新增" : "暂无节点基线"}
              </small>
            )}
            {source && baseline && (
              <small title={"V" + source.revision + " · " + baseline}>
                {source.revision === p.review?.original ? "立项" : "批准"}基线{" "}
                {md(baseline)}{" "}
                <b
                  className={
                    delta && delta > 0 ? "later" : delta ? "earlier" : ""
                  }
                >
                  {varianceLabel({ baseline, actual, due, delta })}
                </b>
              </small>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function DeliveryOptions({
  task,
  plan,
  update,
  can,
  independent,
  setIndependent,
}: Props & { independent: boolean; setIndependent: (v: boolean) => void }) {
  const { s } = usePlan();
  const d = task.delivery!;
  const [custom, setCustom] = useState<{
    revision: number;
    profile: number[];
  }>();
  const split = !!d.actual || independent;
  const patch = (change: Partial<Delivery>) =>
    update({
      ...task,
      ...(split && change.repair !== undefined
        ? { days: fmt(task.days - d.repair + change.repair) }
        : {}),
      delivery: { ...d, ...change },
    });
  const warning = deliveryWarning(task);
  const development = fmt(task.days - d.repair);
  const percent = task.days ? fmt((100 * d.repair) / task.days) : 0;
  return (
    <section className="dualOptions" aria-label="双阶段研发投入">
      <GateSummary task={task} plan={plan} />
      {d.actual && plan.end && d.actual > plan.end && !task.actual && (
        <p className="modeWarning" role="alert">
          实际准出已晚于计划交付日 {plan.end}。请核对测试周期和修复安排。
        </p>
      )}
      {d.actual && !task.actual && (
        <p>开发投入已确认。修改修复预留会等量调整总工作量，保留原开发排期。</p>
      )}
      <fieldset disabled={!can}>
        {!d.actual && can && (
          <div
            className="segments dualEstimate"
            role="group"
            aria-label="工作量估算方式"
          >
            {[false, true].map((value) => (
              <button
                key={String(value)}
                type="button"
                aria-pressed={value === split}
                className={value === split ? "on" : ""}
                onClick={() => setIndependent(value)}
              >
                {value ? "分别估算" : "按总量分配"}
              </button>
            ))}
          </div>
        )}
        <div className="dualSplit">
          {split && (
            <label>
              开发投入（人日）
              <input
                type="number"
                readOnly={!!d.actual}
                required
                min={0.01}
                step={0.01}
                max={fmt(3000 - d.repair)}
                value={development || ""}
                onChange={(e) =>
                  update({ ...task, days: fmt(+e.target.value + d.repair) })
                }
              />
            </label>
          )}
          <label>
            修复预留（人日）
            <input
              type="number"
              min={0}
              max={
                split
                  ? fmt(3000 - development)
                  : Math.max(0, fmt(task.days - 0.01))
              }
              step={0.01}
              value={d.repair}
              onChange={(e) => patch({ repair: +e.target.value })}
            />
          </label>
          {!split && (
            <div>
              <span>占总量 {percent}%</span>
              <div className="dualQuick">
                {[0, 10, 20, 30].map((n) => (
                  <button
                    type="button"
                    key={n}
                    aria-pressed={d.repair === fmt((task.days * n) / 100)}
                    onClick={() =>
                      patch({ repair: fmt((task.days * n) / 100) })
                    }
                  >
                    {n}%
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="dualBudget">
          <div>
            <i style={{ width: Math.max(0, 100 - percent) + "%" }} />
          </div>
          <span>开发 {development} 人日</span>
          <span>修复 {d.repair} 人日</span>
          <b>合计 {task.days} 人日</b>
        </div>
        <div className="dualTiming">
          <label>
            测试周期
            <input
              type="number"
              min={1}
              max={365}
              step={1}
              value={d.testDays || ""}
              onChange={(e) => patch({ testDays: +e.target.value })}
            />
          </label>
          <label>
            单位
            <Select
              aria-label="测试周期单位"
              value={d.unit}
              onChange={(e) =>
                patch({ unit: e.target.value as Delivery["unit"] })
              }
            >
              <option value="work">工作日</option>
              <option value="calendar">自然日</option>
            </Select>
          </label>
          <label>
            修复安排
            <Select
              value={d.strategy}
              onChange={(e) => {
                const strategy = e.target.value as Delivery["strategy"];
                if (d.profile)
                  setCustom({ revision: s.revision, profile: d.profile });
                patch({
                  strategy,
                  profile:
                    strategy === "custom"
                      ? custom?.revision === s.revision
                        ? custom.profile
                        : initialRepairs(task, s.data.calendar)
                      : undefined,
                });
              }}
            >
              <option value="parallel">伴随测试修复</option>
              <option value="after">测试后集中修复</option>
              <option value="custom">自定义修复波形</option>
            </Select>
          </label>
        </div>
        <p>
          从计划准出的次日起计算测试周期，测试本身不占研发人力。
          {d.strategy === "custom"
            ? "修复波形仅含工作日，0 表示当天不预留。"
            : d.strategy === "after"
              ? "测试结束后按默认日投入安排修复。"
              : "修复预留在测试期的工作日均摊，每天最多 1 人日，排不下的部分顺延。"}
        </p>
        {d.strategy === "custom" && (
          <RepairCurve
            d={d}
            release={plan.release}
            patch={patch}
            split={split}
            total={task.days}
          />
        )}
      </fieldset>
      {warning && (
        <p className="modeWarning" role="alert">
          {warning}
        </p>
      )}
    </section>
  );
}

function RepairCurve({
  d,
  release,
  patch,
  total,
  split,
}: {
  d: Delivery;
  release: string;
  patch: (v: Partial<Delivery>) => void;
  total: number;
  split: boolean;
}) {
  const { s } = usePlan();
  const profile = d.profile ?? [];
  const [selected, select] = useState(0);
  const index = Math.max(0, Math.min(selected, profile.length - 1));
  const offset = Math.floor(index / 7) * 7;
  const days: string[] = [];
  if (release)
    for (const day of workingDays(add(release, 1), s.data.calendar)) {
      days.push(day);
      if (days.length >= offset + 7) break;
    }
  const dayLabel = (i: number) =>
    days[i] ? md(days[i]) : "第" + (i + 1) + "天";
  const balance = repairBalance(d);
  const sum = fmt(d.repair - balance);
  function change(i: number, v: number) {
    const next = profile.slice();
    next[i] = fmt(Math.min(1, Math.max(0, v)));
    patch({ profile: next });
  }
  return (
    <div className="repairCurve">
      <div className="flex">
        <strong>
          修复波形 · {sum} / {d.repair} 人日
        </strong>
        <button
          type="button"
          className="icon tiny push"
          aria-label="前七个修复工作日"
          disabled={!offset}
          onClick={() => select(offset - 7)}
        >
          <ChevronLeft />
        </button>
        <button
          type="button"
          className="icon tiny"
          aria-label="后七个修复工作日"
          disabled={offset + 7 >= profile.length}
          onClick={() => select(offset + 7)}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="repairDays">
        {profile.slice(offset, offset + 7).map((v, n) => {
          const i = offset + n;
          return (
            <button
              key={i}
              type="button"
              aria-label={dayLabel(i) + " 修复 " + v + " 人日"}
              aria-pressed={i === index}
              onClick={() => select(i)}
            >
              <span>{v}</span>
              <i>
                <b style={{ height: v * 100 + "%" }} />
              </i>
              {dayLabel(i)}
            </button>
          );
        })}
      </div>
      <div className="repairControls">
        <label>
          {dayLabel(index)} 修复
          <input
            aria-label="当日修复投入"
            value={profile[index] ?? 0}
            type="number"
            step=".01"
            min="0"
            max="1"
            onChange={(e) => change(index, +e.target.value)}
          />
        </label>
        <input
          type="range"
          aria-label="调整当日修复比例"
          min="0"
          max="1"
          step=".01"
          value={profile[index] ?? 0}
          onChange={(e) => change(index, +e.target.value)}
        />
        <button
          type="button"
          className="plain blue"
          disabled={profile.length >= MAX_WORKDAYS}
          onClick={() => {
            select(profile.length);
            patch({ profile: [...profile, 0] });
          }}
        >
          加一天
        </button>
        <button
          type="button"
          className="plain"
          disabled={profile.length <= 1}
          onClick={() => {
            const values = profile.slice();
            values.splice(index, 1);
            patch({ profile: values });
          }}
        >
          移除当天
        </button>
      </div>
      {!!balance && (split ? sum + total - d.repair <= 3000 : sum < total) && (
        <button
          type="button"
          className="plain blue"
          onClick={() => patch({ repair: sum })}
        >
          将预留改为 {sum} 人日
          {split ? "，同步调整总量" : "，保持总量不变"}
        </button>
      )}
    </div>
  );
}
