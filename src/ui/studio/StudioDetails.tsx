import { useState, useMemo } from "react";
import {
  type Data,
  type Project,
  type Task,
  containers,
  schedule,
  fmt,
} from "../../domain/plan";
import { workLabels } from "../../domain/workLabels";
import { affectedStudioLayouts } from "../../domain/studioReconcile";
import { fixedStudioChanges } from "../../domain/versionTree";
import { usePlan } from "../common";
import { batchTaskLabel } from "../taskLabels";
import { relationLabels, dependencySignature } from "../../domain/relations";
import { normalizeStudio } from "../../domain/studioOrder";
import { describeChanges, replace, type Studio, type Command } from "./draft";
import { wireKey } from "./studioWires";

export function FeatureSelection({
  ctx,
  onChoose,
}: {
  ctx: Studio;
  onChoose: (ids: string[]) => void;
}) {
  const [chosen, set] = useState<string[]>([]);
  const options = ctx.tree.rows.filter((n) => n.feature && n.leaves.length);
  const all = ctx.layout.order.filter(
    (id) => !ctx.batches.has(id) && !ctx.fixed.has(id) && !ctx.blocked.get(id),
  );
  const wanted = new Set(
    chosen.flatMap(
      (id) => ctx.tree.byId.get(id)?.leaves.map((t) => t.id) ?? [],
    ),
  );
  const ready = all.filter((id) => wanted.has(id));
  const assigned = ready.filter((id) => ctx.task(id).owner);
  return (
    <>
      <p>
        按原优先级选择执行项，跳过已有批次、固定投入和受保护的任务。非连续区间分别成批。
      </p>
      {options.length === 0 && <p>没有包含执行项的特性，请在左侧直接划选。</p>}
      {options.map((n) => (
        <label className="studioFeature" key={n.id}>
          <input
            type="checkbox"
            checked={chosen.includes(n.id)}
            onChange={(e) =>
              set(
                e.target.checked
                  ? [...chosen, n.id]
                  : chosen.filter((id) => id !== n.id),
              )
            }
          />
          <span>{ctx.label(n.id)}</span>
          <small>{n.leaves.length} 项</small>
        </label>
      ))}
      <div className="studioActions">
        <span>
          {ready.length} 项可选，跳过 {wanted.size - ready.length} 项
        </span>
        {assigned.length > 0 && (
          <small>
            已有负责人的 {assigned.length} 项将保留原人选，除非单独选中改派。
          </small>
        )}
        <button
          className="primary"
          disabled={ready.length === assigned.length}
          onClick={() => onChoose(ready.filter((id) => !ctx.task(id).owner))}
        >
          选择未指派项
        </button>
        {!!assigned.length && (
          <button className="btn" onClick={() => onChoose(ready)}>
            包含改派，共 {ready.length} 项
          </button>
        )}
      </div>
    </>
  );
}
export function Relations({
  ctx,
  pairs,
  enabled,
  apply,
}: {
  ctx: Studio;
  pairs?: ReadonlySet<string>;
  enabled: boolean;
  apply: (c: Command) => void;
}) {
  const rows = pairs
    ? ctx.edges.filter((e) => pairs.has(wireKey(e)))
    : ctx.edges;
  return (
    <>
      {pairs && rows.length > 1 ? (
        <p>此处有 {rows.length} 条依赖线重叠。请核对前置和后续任务。</p>
      ) : (
        <p>
          箭头指向后续任务。新增依赖默认要求前置完成后的下一个工作日才能开工。跨项目和上级约束在原任务的依赖面板维护。
        </p>
      )}
      {!rows.length && (
        <p>暂时没有直接依赖。可在时间轴上拖动任务条末端圆点建立连接。</p>
      )}
      {rows.map((e) => (
        <div className="studioPair" key={wireKey(e)}>
          <div>
            <b>
              {ctx.dependencyPath(e.id)} → {ctx.dependencyPath(e.target)}
            </b>
            <small>
              {relationLabels[e.type as keyof typeof relationLabels]}
              {e.release ? " · 开发准出" : ""}
              {e.lag ? " · 间隔 " + e.lag + " 个工作日" : ""}
              {e.bad ? " · 需核对日期" : ""}
            </small>
          </div>
          {ctx.ranks.has(e.id) && (
            <button
              className="btn red"
              disabled={!enabled}
              onClick={() =>
                apply({ kind: "unlink", id: e.id, target: e.target })
              }
            >
              解除依赖
            </button>
          )}
        </div>
      ))}
    </>
  );
}
export function SavedCascade({
  data,
  changes,
}: {
  data: Data;
  changes: [string, string][];
}) {
  const labels = workLabels(data);
  const starts = new Map<string, string>();
  for (const project of data.projects)
    for (const group of containers(project))
      for (const task of group.tasks) starts.set(task.id, task.start);
  return (
    <div className="studioDiff">
      <b>已联动顺延 {changes.length} 项</b>
      {changes.map(([id, date]) => (
        <div key={id}>
          {labels.get(id)?.path ?? id}
          <small>
            开工日期 · {starts.get(id) || "未排期"} → {date}
          </small>
        </div>
      ))}
    </div>
  );
}

export function Changes({
  ctx,
  original,
  save,
  disabled,
}: {
  ctx: Studio;
  original: Project;
  save: () => void;
  disabled: boolean;
}) {
  const {
    s: { me },
  } = usePlan();
  const related = useMemo(
    () => affectedStudioLayouts(ctx.data, ctx.project.id),
    [ctx],
  );
  const denied =
    !me.manager &&
    related.some(({ project }) => !me.projects.includes(project.id));
  const old = normalizeStudio(replace(ctx.data, original), original),
    rows = describeChanges(original, ctx.project);
  const fixedChanges = fixedStudioChanges(old, ctx.layout);
  const changedCount =
    fixedChanges.size + rows.filter(({ id }) => !fixedChanges.has(id)).length;
  const ranks = new Map(old.order.map((id, i) => [id, i]));
  const moved = ctx.layout.order.filter((id, i) => ranks.get(id) !== i);
  const describe = (
    t: Task,
    item: ReturnType<typeof schedule>,
    showStart: boolean,
  ) => {
    return [
      ctx.person(t.owner),
      ...(showStart && t.start ? ["开工日期 " + t.start] : []),
      item.start
        ? (showStart ? "排期 " : "") + item.start + " – " + item.end
        : "未排期",
      fmt(t.days) + " 人日",
    ].join(" · ");
  };
  const batches = (list: string[][]) =>
    list
      .map((group) =>
        group.map((id) => batchTaskLabel(ctx.label(id, true))).join("、"),
      )
      .join(" / ") || "无";
  const fixed = (f: (typeof old.fixed)[number] | undefined) =>
    f ? `${f.from} – ${f.to} · 每工作日 ${f.rate} 人日` : "未设置";
  const changedBatches =
    JSON.stringify(old.batches) !== JSON.stringify(ctx.layout.batches);
  const preds = (t: Task) =>
    t.predecessors
      ?.map((p) => {
        const name = ctx.dependencyPath(p.id);
        const type = p.type ?? "FS";
        return (
          name +
          "（" +
          type +
          " " +
          relationLabels[type] +
          (p.gate ? " · 开发准出" : "") +
          " · 间隔 " +
          p.lag +
          " 个工作日）"
        );
      })
      .join("、") || "无";
  return (
    <>
      <p>
        {changedCount} 个执行项有改动
        {fixedChanges.size > 0 && `，其中 ${fixedChanges.size} 项调整固定投入`}
        {moved.length > 0 && `，${moved.length} 项调整优先级`}
        {changedBatches &&
          (old.batches.length === ctx.layout.batches.length
            ? "，批次编排有调整"
            : `，批次调整 ${old.batches.length} → ${ctx.layout.batches.length} 批`)}
        。保存将作为一次项目变更提交。
      </p>
      {related.map(({ project, before, after }) => {
        const ranks = new Map(before.order.map((v, i) => [v, i]));
        return (
          <div className="studioWarn" key={project.id}>
            <b>跨项目依赖还会调整「{project.name}」</b>
            {after.order.map(
              (id, i) =>
                i !== ranks.get(id) && (
                  <div key={id}>
                    {ctx.dependencyPath(id)}　优先级 {ranks.get(id)! + 1} →{" "}
                    {i + 1}
                  </div>
                ),
            )}
            {before.batches.length !== after.batches.length && (
              <div>
                原 {before.batches.length} 批，现拆分为 {after.batches.length}{" "}
                批
              </div>
            )}
          </div>
        );
      })}
      {denied && (
        <p className="studioWarn">
          你没有全部受影响项目的编辑权限。请撤销相关连线或联系工作组管理员。
        </p>
      )}
      {ctx.issues.size > 0 && (
        <div className="studioWarn">
          {[...ctx.issues].map(([id, issues]) => (
            <div key={id}>
              {ctx.label(id, true)} · {issues.join("。")}
            </div>
          ))}
        </div>
      )}
      {changedBatches && (
        <div className="studioDiff">
          <b>联动批次</b>
          <small>原 · {batches(old.batches)}</small>
          <div>现 · {batches(ctx.layout.batches)}</div>
        </div>
      )}
      {[...fixedChanges].map(([id, [before, after]]) => (
        <div className="studioDiff" key={"fixed:" + id}>
          <b>固定投入 · {ctx.label(id, true)}</b>
          <small>原 · {fixed(before)}</small>
          <div>现 · {fixed(after)}</div>
        </div>
      ))}
      {moved.length > 0 && (
        <div className="studioDiff">
          <b>优先级</b>
          {moved.map((id) => (
            <div key={id}>
              {ctx.label(id, true)}　{ranks.get(id)! + 1} →{" "}
              {ctx.ranks.get(id)! + 1}
            </div>
          ))}
        </div>
      )}
      {rows.map(({ id, before, after }) => {
        const oldPlan = schedule(before, ctx.data.calendar);
        const newPlan = schedule(after, ctx.data.calendar);
        // A rest-day start can move without changing the working-day range.
        const showStart =
          before.start !== after.start &&
          (oldPlan.start !== before.start || newPlan.start !== after.start);
        const from = describe(before, oldPlan, showStart);
        const to = describe(after, newPlan, showStart);
        const reassigned = before.owner !== after.owner;
        const warning = reassigned && ctx.roleWarning(after.role, after.owner);
        return (
          <div key={id} className="studioDiff">
            <b>{ctx.label(id)}</b>
            {(reassigned || from !== to) && (
              <>
                <small>原 · {from}</small>
                <div>现 · {to}</div>
              </>
            )}
            {warning && <small className="studioAssignReason">{warning}</small>}
            {dependencySignature(before.predecessors) !==
              dependencySignature(after.predecessors) && (
              <div>
                前置 · {preds(before)} → {preds(after)}
              </div>
            )}
            {(before.rate !== after.rate ||
              JSON.stringify(before.profile) !==
                JSON.stringify(after.profile)) && <div>每日投入已调整</div>}
          </div>
        );
      })}
      <div className="studioActions">
        <button
          className="primary"
          disabled={disabled || denied}
          onClick={save}
        >
          确认保存
        </button>
      </div>
    </>
  );
}
export function RiskList({
  ctx,
  choose,
}: {
  ctx: Studio;
  choose: (id: string) => void;
}) {
  return (
    <>
      {Array.from(ctx.issues, ([id, reasons]) => (
        <button key={id} className="studioListBtn" onClick={() => choose(id)}>
          <strong>{ctx.label(id, true)}</strong>
          <small>{reasons.join("。")}</small>
        </button>
      ))}
    </>
  );
}
