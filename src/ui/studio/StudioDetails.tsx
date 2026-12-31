import { useState, useMemo } from "react";
import { ChevronDown, LocateFixed } from "lucide-react";
import { distinctLabels, labelSearchKey } from "../../domain/names";
import {
  type Data,
  type Task,
  containers,
  forecastDue,
  type schedule,
  fmt,
} from "../../domain/plan";
import { worseViolation } from "../../domain/dependencies";
import { workLabels } from "../../domain/workLabels";
import { studioLabels } from "../../domain/studioOrder";
import {
  affectedStudioLayouts,
  studioBatchSplits,
} from "../../domain/studioReconcile";
import { indexTree } from "../../domain/tree";
import { fixedStudioChanges } from "../../domain/versionTree";
import { usePlan } from "../common";
import { batchTaskLabel, dependencyTaskLabel, quoteLabel } from "../taskLabels";
import {
  relationLabels,
  dependencySignature,
  type Rule,
} from "../../domain/relations";
import { code, describeChanges, type Studio } from "./draft";
import { reassignmentDelayCounter } from "./assignment";
import { PAGE_SIZE, WorkListPage } from "../WorkListPage";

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
        按优先级选择任务，跳过已分组、固定投入和受保护的任务。连续选中两项及以上才会成组。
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

// A risk belongs to a task. Compare the original bookings, including their
// cross-project load, with the draft before presenting the changed rows.
function reviewRisks(original: Studio, ctx: Studio) {
  const attention = new Map<string, string[]>();
  const existing = new Map<string, string[]>();
  let resolved = 0;
  for (const id of ctx.layout.order) {
    const prior = original.risks.get(id)!;
    const current = ctx.risks.get(id)!;
    const before = original.model.items.get(id)!;
    const item = ctx.model.items.get(id)!;
    const due = forecastDue(item.task, item.end);
    const dueBefore = forecastDue(before.task, before.end);
    const late = !item.task.actual && due > ctx.project.to;
    const early =
      !item.task.actual && item.start && item.start < ctx.project.from;
    const wasLate = !before.task.actual && dueBefore > ctx.project.to;
    const wasEarly =
      !before.task.actual && before.start && before.start < ctx.project.from;
    if (!late && !early && !ctx.issues.has(id)) {
      if (wasLate || wasEarly || original.issues.has(id)) resolved++;
      continue;
    }
    const notes = [...(ctx.issues.get(id) ?? [])];
    if (early)
      notes.unshift(
        `预计 ${item.start} 开工，早于项目开始日 ${ctx.project.from}`,
      );
    if (late)
      notes.unshift(`预计 ${due} 交付，超出项目结束日 ${ctx.project.to}`);
    const oldLoads = new Map(
      original.model.errors
        .get(id)
        ?.map((cell) => [cell.day, fmt(cell.used - cell.limit)]),
    );
    const worse =
      (late && (!wasLate || due > dueBefore)) ||
      (early && (!wasEarly || item.start < before.start)) ||
      worseViolation(current, prior) ||
      (current.deadlines.length &&
        current.due > current.deadlines[0].date &&
        current.due > prior.due) ||
      ctx.model.errors
        .get(id)
        ?.some(
          (cell) =>
            item.task.owner !== before.task.owner ||
            fmt(cell.used - cell.limit) > (oldLoads.get(cell.day) ?? 0),
        );
    (worse ? attention : existing).set(id, notes);
  }
  return { attention, existing, resolved };
}

// An inherited constraint belongs to its ancestor. Keep it out of the
// editable links and explain what remains after removing a direct link.
export function InheritedPredecessors({
  ctx,
  id,
  review = false,
}: {
  ctx: Studio;
  id: string;
  review?: boolean;
}) {
  const rules = ctx.risks.get(id)!.rules.filter((r) => r.target.id !== id);
  const [expanded, setExpanded] = useState(false);
  if (!rules.length) return null;
  const inline = review && rules.length <= 3;
  return (
    <div className="studioInherited">
      {review && <strong>上级前置仍生效</strong>}
      {!inline && (
        <button
          type="button"
          className="link"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "收起" : "查看"} {rules.length} 条上级前置
        </button>
      )}
      {(inline || expanded) && (
        <ReasonList
          subject="上级前置"
          id={id}
          rules={rules}
          reasons={rules.map(
            (rule) =>
              ctx.predecessorLabel(id, rule) +
              " · " +
              relationLabels[rule.type] +
              (rule.gate ? " · 开发准出" : "") +
              (rule.lag ? " · 间隔 " + rule.lag + " 个工作日" : ""),
          )}
        />
      )}
    </div>
  );
}

export function Changes({
  ctx,
  original,
  pendingShift,
  onReturnToPlace,
  save,
  disabled,
}: {
  ctx: Studio;
  original: Studio;
  pendingShift?: {
    label: string;
    from: string;
    to: string;
    reassignmentOnly: boolean;
    apply: () => void;
  };
  onReturnToPlace?: (id: string) => void;
  save: () => void;
  disabled: boolean;
}) {
  const {
    s: { me },
  } = usePlan();
  const related = useMemo(() => {
    const changes = affectedStudioLayouts(ctx.data, ctx.project.id);
    if (!changes.length) return [];
    const projects = distinctLabels(ctx.data.projects);
    return changes.map(({ project, before, after }) => ({
      project,
      title: quoteLabel(projects.get(project.id)!),
      label: studioLabels(indexTree(project)),
      splits: studioBatchSplits(before.batches, after.batches),
      ranks: new Map(before.order.map((id, i) => [id, i])),
      order: after.order,
    }));
  }, [ctx]);
  const splitCount = related.reduce(
    (sum, change) => sum + change.splits.length,
    0,
  );
  const denied =
    !me.manager &&
    related.some(({ project }) => !me.projects.includes(project.id));
  const { attention, existing, resolved } = useMemo(
    () => reviewRisks(original, ctx),
    [original, ctx],
  );
  const old = original.layout,
    rows = describeChanges(original.project, ctx.project);
  const delayDays = reassignmentDelayCounter(ctx.data.calendar);
  const unplaced = rows.filter(
    ({ before, after }) =>
      before.owner !== after.owner && !!after.owner && !after.start,
  );
  const firstUnplaced = unplaced.reduce<string | undefined>(
    (first, { id }) =>
      !first || ctx.ranks.get(id)! < ctx.ranks.get(first)! ? id : first,
    undefined,
  );
  const changedIds = new Set(rows.map(({ id }) => id));
  // The changed item itself may be fine but displace an unchanged task.
  const impacted = [...attention].filter(([id]) => !changedIds.has(id));
  rows.sort(
    (a, b) => Number(attention.has(b.id)) - Number(attention.has(a.id)),
  );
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
        const name = dependencyTaskLabel(ctx.dependencyPath(p.id));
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
      {pendingShift && (
        <div className="studioPendingShift">
          <strong>
            {pendingShift.label} · 起点 {pendingShift.to} 尚未应用
          </strong>
          <div>
            当前草稿仍从 {pendingShift.from}{" "}
            开始。应用改期会整体平移，保留逐日投入。
          </div>
        </div>
      )}
      <p>
        {changedCount} 个执行项有改动
        {fixedChanges.size > 0 && `，其中 ${fixedChanges.size} 项调整固定投入`}
        {moved.length > 0 && `，${moved.length} 项调整优先级`}
        {changedBatches &&
          (old.batches.length === ctx.layout.batches.length
            ? "，批次编排有调整"
            : `，批次调整 ${old.batches.length} → ${ctx.layout.batches.length} 批`)}
        {related.length > 0 && `。另影响 ${related.length} 个项目`}
        {splitCount > 0 && `，其中 ${splitCount} 个批次的成员有变化`}
        。保存将作为一次项目变更提交。
      </p>
      {(attention.size > 0 || resolved > 0) && (
        <div className="studioReviewSummary">
          {attention.size > 0 && (
            <strong>新增或加重风险 {attention.size} 项</strong>
          )}
          {resolved > 0 && <span>已消除风险 {resolved} 项</span>}
        </div>
      )}
      {firstUnplaced && (
        <div className="studioWarn">
          <div className="studioFlex">
            <strong>{unplaced.length} 项已分人，尚未落位</strong>
            {onReturnToPlace && (
              <button
                type="button"
                className="btn"
                disabled={disabled}
                onClick={() => onReturnToPlace(firstUnplaced)}
              >
                返回落位
              </button>
            )}
          </div>
          未确认落位的任务会保留负责人和工作量，虚线预估日期不会写入计划。
        </div>
      )}
      {related.map(({ project, title, label, splits, ranks, order }) => {
        const members = (ids: string[]) =>
          ids.map((id) => batchTaskLabel(label(id, true))).join("、");
        return (
          <div className="studioWarn studioRelated" key={project.id}>
            <b>跨项目依赖还会调整{title}</b>
            {splits.map(({ number, detached, groups }) => (
              <div key={number} className="studioBatchImpact">
                <strong>原 {code(number - 1)} 批</strong>
                {groups.length === 0 ? (
                  <>
                    解散 · {members(detached)}
                  </>
                ) : (
                  <>
                    {groups.length > 1 && `拆成 ${groups.length} 批`}
                    {detached.length > 0 && (
                      <>
                        ，移出 {detached.length} 项 · {members(detached)}
                      </>
                    )}
                    {groups.map((group, i) => (
                      <div key={group[0]}>
                        {groups.length === 1 ? "仍在同组" : `第 ${i + 1} 组`} ·{" "}
                        {members(group)}
                      </div>
                    ))}
                  </>
                )}
              </div>
            ))}
            {order.map(
              (id, i) =>
                i !== ranks.get(id) && (
                  <div key={id}>
                    {label(id, true)}　优先级 {ranks.get(id)! + 1} → {i + 1}
                  </div>
                ),
            )}
          </div>
        );
      })}
      {denied && (
        <p className="studioWarn">
          你没有全部受影响项目的编辑权限。请撤销相关连线或联系工作组管理员。
        </p>
      )}
      {rows.map(({ id, before, after }) => {
        const oldPlan = original.model.items.get(id)!;
        const newPlan = ctx.model.items.get(id)!;
        // A rest-day start can move without changing the working-day range.
        const showStart =
          before.start !== after.start &&
          (oldPlan.start !== before.start || newPlan.start !== after.start);
        const from = describe(before, oldPlan, showStart);
        const to = describe(after, newPlan, showStart);
        const reassigned = before.owner !== after.owner;
        // Use the final draft dates. A later move or rebase may have
        // changed the estimate that was shown when choosing the owner.
        const delay =
          reassigned && after.owner
            ? delayDays(oldPlan.end, newPlan.end)
            : 0;
        const warning = reassigned && ctx.roleWarning(after.role, after.owner);
        return (
          <div key={id} className="studioDiff">
            <b>{ctx.label(id)}</b>
            {(reassigned || from !== to) && (
              <>
                <small>原 · {from}</small>
                <div>
                  现 · {to}
                  {delay > 0 && <strong> · 较原计划晚 {delay} 工作日</strong>}
                </div>
              </>
            )}
            {warning && <small className="studioAssignReason">{warning}</small>}
            {attention.has(id) && (
              <small className="studioAssignReason">
                {attention.get(id)!.join("。")}
              </small>
            )}
            {dependencySignature(before.predecessors) !==
              dependencySignature(after.predecessors) && (
              <>
                <div>
                  直接前置 · {preds(before)} → {preds(after)}
                </div>
                <InheritedPredecessors ctx={ctx} id={id} review />
              </>
            )}
            {(before.rate !== after.rate ||
              JSON.stringify(before.profile) !==
                JSON.stringify(after.profile)) && (
              <div>
                每日投入已调整
                {newPlan.slots.length > 0 &&
                  newPlan.slots.length <= 5 &&
                  !after.delivery &&
                  " · " +
                    newPlan.slots.map((slot) => slot.load).join(" + ") +
                    " 人日"}
              </div>
            )}
          </div>
        );
      })}
      {impacted.length > 0 && (
        <div className="studioWarn">
          <b>同时影响</b>
          {impacted.map(([id, notes]) => (
            <div key={id}>
              {ctx.label(id, true)} · {notes.join("。")}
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
              {ctx.label(id, true)}　优先级 {ranks.get(id)! + 1} →{" "}
              {ctx.ranks.get(id)! + 1}
            </div>
          ))}
        </div>
      )}
      {existing.size > 0 && (
        <details className="studioExistingRisks">
          <summary>已有风险 {existing.size} 项 · 本次未加重</summary>
          {[...existing].map(([id, notes]) => (
            <div key={id}>
              {ctx.label(id, true)} · {notes.join("。")}
            </div>
          ))}
        </details>
      )}
      <div className="studioActions">
        {pendingShift && (
          <button
            className="primary"
            data-initial-focus
            disabled={disabled}
            onClick={pendingShift.apply}
          >
            应用改期后预览
          </button>
        )}
        <button
          className={pendingShift ? "btn" : "primary"}
          disabled={disabled || denied}
          onClick={save}
        >
          {pendingShift
            ? pendingShift.reassignmentOnly
              ? "只保存改派"
              : "按当前草稿保存"
            : "确认保存"}
        </button>
      </div>
    </>
  );
}
function ReasonList({
  subject,
  id,
  rules,
  reasons,
}: {
  subject: "上级前置" | "风险原因";
  id: string;
  rules: Rule[];
  reasons: string[];
}) {
  const [query, setQuery] = useState("");
  const text = labelSearchKey(query);
  const searching = !!text;
  // Literal quotes are escaped on screen. Match both the displayed sentence
  // and the original names, without interpreting user text as punctuation.
  const keys = useMemo(() => {
    if (!searching) return [];
    return reasons.map((reason, index) => {
      // Dependency violations precede any deadline or capacity notes.
      const rule = rules[index];
      if (!rule) return labelSearchKey(reason);
      const parent = rule.target.id === id ? "" : " " + rule.target.path;
      return labelSearchKey(reason + " " + rule.source.path + parent);
    });
  }, [searching, reasons, rules, id]);
  const matches = useMemo(() => {
    if (!text) return reasons;
    const terms = text.split(" ");
    return reasons.filter((_, i) =>
      terms.every((term) => keys[i].includes(term)),
    );
  }, [text, reasons, keys]);
  const list = (offset: number) => (
    <ol className="studioReasonList" start={offset + 1}>
      {matches.slice(offset, offset + PAGE_SIZE).map((reason, i) => (
        <li key={i}>{reason}</li>
      ))}
    </ol>
  );
  if (reasons.length <= PAGE_SIZE)
    return (
      <div
        className="studioReasonScroll"
        role="region"
        aria-label={subject + "列表"}
        tabIndex={0}
      >
        {list(0)}
      </div>
    );
  return (
    <WorkListPage
      subject={subject}
      query={query}
      setQuery={setQuery}
      count={matches.length}
    >
      {list}
    </WorkListPage>
  );
}

export function RiskList({
  ctx,
  choose,
}: {
  ctx: Studio;
  choose: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState<string>();
  return (
    <>
      {Array.from(ctx.issues, ([id, reasons]) => {
        const task = ctx.label(id, true);
        const compact = reasons.length > 3;
        const open = compact && expanded === id;
        return (
          <div className="studioRiskItem" key={id}>
            <div className="studioRiskHeader">
              <button
                className="studioListBtn"
                title="在时间轴上定位任务"
                onClick={() => choose(id)}
              >
                <LocateFixed size={15} aria-hidden="true" />
                <strong>{task}</strong>
                <small>{compact ? reasons[0] : reasons.join("。")}</small>
              </button>
              {compact && (
                <button
                  type="button"
                  className="studioReasonToggle"
                  aria-label={
                    task +
                    "，" +
                    (open ? "收起" : "查看") +
                    " " +
                    reasons.length +
                    " 条原因"
                  }
                  aria-expanded={open}
                  onClick={() => setExpanded(open ? undefined : id)}
                >
                  {reasons.length} 条原因
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
              )}
            </div>
            {open && (
              <ReasonList
                subject="风险原因"
                id={id}
                rules={ctx.risks.get(id)!.violations.map((v) => v.rule)}
                reasons={reasons}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
