import { useMemo, useState } from "react";
import {
  add,
  availability,
  fmt,
  overloads,
  schedule,
  validDate,
} from "../../domain/plan";
import { indexTree } from "../../domain/tree";
import { DecimalInput, validDecimal } from "../DecimalInput";
import { fixedTarget, monthEnd, run, type Command, type Studio } from "./draft";

type Fix = Extract<Command, { kind: "fix" }>;
export type FixedInput = Pick<Fix, "id" | "owner" | "from" | "to"> & {
  target: string;
  rate: string;
};

function preview(ctx: Studio, command: Fix) {
  if (!command.owner) return { error: "请选择固定投入负责人" };
  try {
    const data = run(ctx.data, ctx.project.id, ctx.day, command);
    const project = data.projects.find((p) => p.id === ctx.project.id)!;
    const task = indexTree(project).byId.get(command.id)!.task!;
    const { slots } = schedule(task, data.calendar);
    // The original model lets availability exclude this task's old booking
    // while retaining concurrent reservations from all other projects.
    const model = ctx.candidateModel();
    const conflicts = overloads(task, model, slots);
    const first = conflicts[0];
    const used = first && availability(task, model, first.day);
    return {
      count: slots.length,
      days: task.days,
      warning: first
        ? `${conflicts.length} 个工作日超载，${first.day} 超出 ${fmt(used.used + first.load - used.limit)} 人日。`
        : "",
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "请核对投入和日期" };
  }
}

export function FixedForm({
  ctx,
  id,
  month,
  restored,
  onEdit,
  apply,
}: {
  ctx: Studio;
  id: string;
  month: string;
  restored?: FixedInput;
  onEdit: (input: FixedInput) => void;
  apply: (command: Command) => void;
}) {
  const task = ctx.task(id);
  const current = ctx.fixed.get(id);
  const { project } = ctx;
  const [input, setInput] = useState<FixedInput>(() => {
    if (restored) return restored;
    const frozen = project.freezeUntil ? add(project.freezeUntil, 1) : "";
    const from =
      current?.from ??
      [month + "-01", project.from, ctx.day, frozen].sort().at(-1)!;
    return {
      id,
      target: fixedTarget(task, ctx.layout),
      owner: task.owner,
      from,
      to: current?.to ?? monthEnd(from.slice(0, 7)),
      rate: String(current?.rate ?? 0.1),
    };
  });
  const { owner, from, to, rate } = input;
  function edit(change: Partial<Pick<FixedInput, "owner" | "from" | "to">>) {
    const next = { ...input, ...change };
    setInput(next);
    onEdit(next);
  }
  const roleWarning = ctx.roleWarning(task.role, owner);
  const command = useMemo<Fix>(
    () => ({ kind: "fix", id, owner, from, to, rate: Number(rate) }),
    [id, owner, from, to, rate],
  );
  const result = useMemo(
    () =>
      validDecimal(rate, 0.01, 1)
        ? preview(ctx, command)
        : { error: "每日投入须为 0.01 至 1 人日，最多两位小数" },
    [ctx, command, rate],
  );
  return (
    <form
      className="studioForm"
      onSubmit={(event) => {
        event.preventDefault();
        if (!result.error) apply(command);
      }}
    >
      <div className="studioFixedFields">
        {restored && (
          <p role="status">
            已保留未应用的输入。请按最新日历和人力余量核对后再应用。
          </p>
        )}
        <label>
          固定投入负责人
          <select
            required
            value={owner}
            onChange={(e) => edit({ owner: e.target.value })}
          >
            <option value="">选择负责人</option>
            {ctx.data.people.map((person) => (
              <option key={person.id} value={person.id}>
                {ctx.person(person.id)}
              </option>
            ))}
          </select>
        </label>
        <label>
          每工作日投入（人日）
          <DecimalInput
            keepInvalid
            label="每工作日投入（人日）"
            value={rate}
            min={0.01}
            max={1}
            onDraft={(text) => onEdit({ ...input, rate: text })}
            onValue={(rate) => setInput({ ...input, rate })}
          />
        </label>
        <label>
          固定开始日期
          <input
            type="date"
            required
            min="2000-01-01"
            max="2099-12-31"
            value={from}
            onChange={(e) => edit({ from: e.target.value })}
          />
        </label>
        <label>
          固定结束日期
          <input
            type="date"
            required
            min={validDate(from) ? from : "2000-01-01"}
            max="2099-12-31"
            value={to}
            onChange={(e) => edit({ to: e.target.value })}
          />
        </label>
        {roleWarning && (
          <p role="status" className="studioWarn">
            {roleWarning}
          </p>
        )}
        {result.error ? (
          <p className="studioWarn" role="status">
            {result.error}
          </p>
        ) : (
          <>
            <p role="status">
              {result.count} 个工作日 × {command.rate} ={" "}
              <strong>{result.days} 人日</strong>
              {result.days !== task.days && `（原 ${task.days} 人日）`}。
              {ctx.batches.has(id)
                ? "本项移出批次并保留依赖。"
                : "单独预留，不随批次移动。"}
              {(from < project.from || to > project.to) && "日期超出项目周期。"}
            </p>
            {result.warning && (
              <p className="studioWarn" role="status">
                {result.warning}
              </p>
            )}
          </>
        )}
        {current && <p>退回待分配将清除负责人和日期，保留工作量及依赖。</p>}
      </div>
      <div className="studioActions">
        {current && (
          <button
            type="button"
            className="btn"
            disabled={!!ctx.blocked.get(id)}
            onClick={() => apply({ kind: "release", ids: [id] })}
          >
            退回待分配
          </button>
        )}
        <button type="submit" className="primary" disabled={!!result.error}>
          应用固定投入
        </button>
      </div>
    </form>
  );
}
