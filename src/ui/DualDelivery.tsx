import { checkDecimals, DecimalInput, type DecimalDraft } from "./DecimalInput";
import { projectBaseline, baselineNode } from "../domain/baselines";
import { ArrowRight, Check } from "lucide-react";
import {
  fmt,
  forecastDue,
  md,
  schedule,
  compareDue,
  type Task,
} from "../domain/plan";
import { varianceLabel } from "../domain/timeline";
import { Select, usePlan } from "./common";
import {
  defaultDelivery,
  estimateLimits,
  initialRepairs,
  repairBalance,
  deliveryWarning,
  type Delivery,
} from "./deliveryDraft";
import { RepairCurve } from "./RepairCurve";
import "./DualDelivery.css";

type Props = {
  task: Task;
  plan: ReturnType<typeof schedule>;
  update: (task: Task, preset?: "repair") => void;
  can: boolean;
};

export function DeliveryChoice({
  task,
  update,
  canSwitch,
  previous,
  last,
}: {
  task: Task;
  update: Props["update"];
  canSwitch: () => boolean;
  previous?: Delivery;
  last?: Delivery;
}) {
  const d = task.delivery;
  return (
    <div className="dualChoice">
      <label>
        交付模式
        <Select
          disabled={!!d?.actual}
          value={d ? "dual" : "single"}
          onChange={(e) => {
            if (!canSwitch()) return;
            update({
              ...task,
              delivery:
                e.target.value === "dual"
                  ? (last ?? defaultDelivery(task.days))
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
        const unbalanced =
          i === 1 && d.strategy === "custom" && repairBalance(d) !== 0;
        const due = actual || (unbalanced ? "" : date);
        const comparison = compareDue(
          baseline,
          due,
          source?.calendar ?? s.data.calendar,
        );
        const { delta } = comparison;
        return (
          <div key={name}>
            {i === 1 && <ArrowRight aria-hidden="true" size={15} />}
            <span>
              {name} · {actual ? "实际" : "预计"}
            </span>
            <strong>
              {actual && <Check size={14} />}{" "}
              {due || (unbalanced ? "待调平" : "待排期")}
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
                  {varianceLabel(comparison)}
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
  custom,
  decimal,
  editEstimate,
  task,
  plan,
  update,
  can,
  independent,
  setIndependent,
  request,
  undoRepair,
}: Props & {
  custom?: number[];
  decimal: (key: string) => DecimalDraft;
  editEstimate: (field: "development" | "repair", amount: number) => void;
  request?: { index: number; profile?: number[] };
  undoRepair?: () => void;
  independent: boolean;
  setIndependent: (v: boolean) => void;
}) {
  const { s } = usePlan();
  const d = task.delivery!;
  const split = !!d.actual || independent;
  const limits = estimateLimits(task.days, d.repair, split);
  const repairDraft = decimal("repair");
  const patch = (change: Partial<Delivery>) =>
    update({ ...task, delivery: { ...d, ...change } });
  const warning = deliveryWarning(task, false);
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
              <DecimalInput
                {...decimal("development")}
                readOnly={!!d.actual}
                {...limits.development}
                value={development || ""}
                onValue={(v) => editEstimate("development", +v)}
              />
            </label>
          )}
          <label>
            修复预留（人日）
            <DecimalInput
              {...repairDraft}
              {...limits.repair}
              value={d.repair}
              onValue={(v) => editEstimate("repair", +v)}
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
                    disabled={decimal("days").invalidDraft !== undefined}
                    aria-pressed={
                      repairDraft.invalidDraft === undefined &&
                      d.repair === fmt((task.days * n) / 100)
                    }
                    onClick={() =>
                      update(
                        {
                          ...task,
                          delivery: {
                            ...d,
                            repair: fmt((task.days * n) / 100),
                          },
                        },
                        "repair",
                      )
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
                if (!checkDecimals(e.target.form)) return;
                const strategy = e.target.value as Delivery["strategy"];
                patch({
                  strategy,
                  profile:
                    strategy === "custom"
                      ? (custom ?? initialRepairs(task, s.data.calendar))
                      : undefined,
                });
              }}
            >
              <option value="parallel">测试期间修复</option>
              <option value="after">测试后集中修复</option>
              <option value="custom">自定义修复波形</option>
            </Select>
          </label>
        </div>
        <p>
          测试周期从计划准出次日起算，测试工作不计入研发人力。
          {d.strategy === "custom"
            ? "仅在工作日安排修复，0 表示暂停。"
            : d.strategy === "after"
              ? "测试结束后按默认日投入安排修复。"
              : "预留的修复工作量按测试期内的工作日均摊，每天最多 1 人日，剩余工作量顺延。"}
        </p>
      </fieldset>
      {d.strategy === "custom" && (
        <RepairCurve
          request={request}
          undo={undoRepair}
          task={task}
          release={plan.release}
          update={update}
          split={split}
          can={can}
        />
      )}
      {warning && (
        <p className="modeWarning" role="alert">
          {warning}
        </p>
      )}
    </section>
  );
}
