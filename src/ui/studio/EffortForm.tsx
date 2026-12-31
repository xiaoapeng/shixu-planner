import { useState } from "react";
import { availability, fmt, overloads, schedule } from "../../domain/plan";
import { withStudioEffort } from "../../domain/studioCapacity";
import { DecimalInput, validDecimal } from "../DecimalInput";
import { fixedTarget, type Command, type Studio } from "./draft";

export type EffortInput = { id: string; target: string; days: string };

// Recompute just this task on each keystroke. The board already includes
// the owner's commitments on other projects and in the current draft.
function preview(ctx: Studio, id: string, days: string) {
  if (!validDecimal(days, 0.01, 3000))
    return { error: "请输入 0.01 至 3000 人日，最多两位小数" };
  try {
    const task = withStudioEffort(ctx.task(id), Number(days));
    const plan = schedule(task, ctx.data.calendar);
    if (task.start && !plan.end)
      return { error: "排期超出可用日期范围，请调整工作量或每日投入" };
    const conflicts = overloads(task, ctx.model, plan.slots);
    const first = conflicts[0];
    const used = first && availability(task, ctx.model, first.day);
    return {
      task,
      plan,
      warning: first
        ? `${conflicts.length} 个工作日超载，${first.day} 超出 ${fmt(used.used + first.load - used.limit)} 人日。`
        : "",
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "请核对工作量" };
  }
}

export function EffortForm({
  ctx,
  id,
  restored,
  onEdit,
  apply,
  cancel,
}: {
  ctx: Studio;
  id: string;
  restored?: EffortInput;
  onEdit: (input: EffortInput) => void;
  apply: (command: Command) => void;
  cancel: () => void;
}) {
  const task = ctx.task(id);
  const [input, setInput] = useState<EffortInput>(
    () =>
      restored ?? {
        id,
        target: fixedTarget(task, ctx.layout),
        days: String(task.days),
      },
  );
  const label = task.delivery ? "总工作量（人日）" : "工作量（人日）";
  const result = preview(ctx, id, input.days);
  const previous = ctx.model.items.get(id)!.end;
  const changed = result.task && result.task.days !== task.days;
  return (
    <form
      className="studioForm"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) apply({ kind: "effort", id, days: result.task.days });
      }}
    >
      <div className="studioFixedFields studioEffortFields">
        <strong>{ctx.label(id)}</strong>
        {restored && <p role="status">已保留输入，请按最新排期核对。</p>}
        <label>
          {label}
          <DecimalInput
            keepInvalid
            label={label}
            min={0.01}
            max={3000}
            value={input.days}
            onDraft={(days) => onEdit({ ...input, days })}
            onValue={(days) => setInput({ ...input, days })}
          />
        </label>
        <div role="status" className="studioEffortResult">
          <p>
            原工作量 {task.days} 人日{ctx.batches.has(id) && " · 仅调整本项"}
          </p>
          {result.task ? (
            <>
              {task.delivery && (
                <p>
                  开发 {fmt(result.task.days - task.delivery.repair)} 人日 ·
                  修复预留 {task.delivery.repair} 人日
                </p>
              )}
              {previous ? (
                <p>
                  预计完成　{previous !== result.plan.end && previous + " → "}
                  <strong>{result.plan.end}</strong>
                </p>
              ) : (
                <p>尚未排期，应用后可继续安排日期。</p>
              )}
              {result.warning && <p className="studioWarn">{result.warning}</p>}
            </>
          ) : (
            <p className="studioWarn">{result.error}</p>
          )}
        </div>
      </div>
      <div className="studioActions">
        <button type="button" className="btn" onClick={cancel}>
          取消
        </button>
        <button type="submit" className="primary" disabled={!changed}>
          应用
        </button>
      </div>
    </form>
  );
}
