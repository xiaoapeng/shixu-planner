import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowRight, RefreshCw, Redo2, Undo2 } from "lucide-react";
import {
  pendingTasks,
  scheduledUnassignedTasks,
  planUnassigned,
  type DateProposal,
} from "../domain/autoSchedule";
import { dependencyWarnings } from "../domain/dependencies";
import {
  containers,
  schedule,
  validDate,
  type Project,
  type State,
  type Task,
} from "../domain/plan";
import { indexTree } from "../domain/tree";
import { pathOf } from "../domain/treeActions";
import { today } from "../runtime";
import { Dialog, usePlan } from "./common";
import { baselineComparison } from "./Impact";
import { AutoPlanPicker } from "./AutoPlanPicker";
import { useDraftUndo } from "./useDraftUndo";
import { historyKeys } from "./shortcuts";
import "./AutoPlan.css";

type Selection = { from: string; ids: string[]; members: string[] };

function applyPlan(project: Project, changes: Map<string, DateProposal>) {
  let changed = 0;
  for (const { tasks } of containers(project)) {
    for (const task of tasks) {
      const row = changes.get(task.id);
      if (!row) continue;
      if (
        (row.fixed
          ? !row.owner || !task.start || task.start !== row.start
          : !!task.start) ||
        task.owner ||
        task.mode ||
        task.actual ||
        task.locked ||
        task.delivery?.actual
      )
        throw Error("执行状态已更新，请重新计算。");
      if (row.fixed) {
        // Assign against the original working days. Preserve every stored
        // field including pauses, the raw start anchor and the repair curve.
        task.owner = row.owner!;
        changed++;
        continue;
      }
      task.start = row.start;
      if (row.owner) {
        task.owner = row.owner;
        if (row.profile) task.profile = row.profile;
        else delete task.profile;
      }
      changed++;
    }
  }
  if (changed !== changes.size) throw Error("项目内容已变化，请重新计算。");
}

function calculate(
  state: State,
  project: Project,
  day: string,
  selection: Selection,
) {
  const tree = indexTree(project);
  const changes = new Map<string, DateProposal>();
  const priorities = new Map(selection.ids.map((id, i) => [id, i + 1]));
  const nameCounts = new Map<string, number>();
  for (const { name } of state.data.people)
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  const people = new Map(
    state.data.people.map(({ id, name, role }) => [
      id,
      {
        id,
        role,
        name: nameCounts.get(name)! > 1 ? name + " · 编号 " + id : name,
      },
    ]),
  );
  const assigned = new Map<string, number>();
  let finish = "";
  const rows = planUnassigned(state.data, project, {
    today: day,
    ...selection,
  }).map((row) => {
    const node = tree.byId.get(row.id)!;
    const task = node.task!;
    const warnings = [...row.warnings];
    if (!row.blocked) {
      changes.set(row.id, row);
      if (finish < row.end) finish = row.end;
      if (row.owner)
        assigned.set(
          row.owner,
          (assigned.get(row.owner) ?? 0) + Math.round(task.days * 100),
        );
      const late = baselineComparison(
        state,
        project,
        task,
        row.end,
        row.release || "",
      );
      warnings.push(
        ...late.filter((item) => item.laterDate).map((item) => item.text),
      );
    }
    const context = [
      pathOf(tree, node.parentId),
      task.days > 0 ? task.days + " 人日" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      ...row,
      warnings,
      context,
      priority: priorities.get(row.id),
      person: people.get(row.owner ?? ""),
      task,
    };
  });
  const issues: string[] = [];
  if (changes.size) {
    const next = structuredClone(project);
    applyPlan(next, changes);
    issues.push(
      ...dependencyWarnings(state.data, {
        ...state.data,
        projects: state.data.projects.map((q) => (q.id === next.id ? next : q)),
      }),
    );
  }
  return {
    rows,
    changes,
    issues,
    finish,
    reordered: rows.some((r, i) => r.priority !== i + 1),
    loads: [...assigned].map(([id, n]) => ({
      person: people.get(id)!,
      days: n / 100,
    })),
  };
}

function DailyLoads({
  task,
  row,
  state,
}: {
  task: Task;
  row: DateProposal;
  state: State;
}) {
  const [show, setShow] = useState(false);
  if (!row.owner) return null;
  return (
    <details
      className="autoPlanLoads"
      onToggle={(e) => setShow(e.currentTarget.open)}
    >
      <summary>逐日投入（人日）</summary>
      {show && (
        <div>
          {schedule(
            {
              ...task,
              owner: row.owner,
              start: row.start,
              profile: row.fixed ? task.profile : row.profile,
            },
            state.data.calendar,
          ).timeline.map(({ day, load }) => (
            <span key={day}>
              {day}{" "}
              {row.release && day > row.release && load > 0 ? "修复 " : ""}
              <b>{load || "暂停"}</b>
            </span>
          ))}
        </div>
      )}
    </details>
  );
}

export function AutoPlan({ back }: { back: () => void }) {
  const { s, p, edit, open, change } = usePlan();
  const [base, setBase] = useState(() => ({
    state: s,
    project: p,
    day: today(),
  }));
  const { state, project, day } = base;
  const [selection, setSelection] = useState<Selection>(() => ({
    from: project.from > day ? project.from : day,
    ids: [],
    members: [],
  }));
  const { from, ids, members } = selection;
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [notice, setNotice] = useState("");
  const [blockedOnly, filter] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // A late receipt can close only the preview that was submitted. Returning
  // to the picker or recalculating starts a new draft, even with the same IDs.
  const draftGeneration = useRef(0);
  useLayoutEffect(() => {
    draftGeneration.current++;
  }, [base, selection, review]);
  const same =
    state.id === s.id && state.me.id === s.me.id && p.id === project.id;
  const stale =
    expired || day !== today() || state.revision !== s.revision || !same;
  const history = useDraftUndo(selection, setSelection, {
    root,
    enabled: !review && !busy && !stale,
    scope: state.revision,
  });
  function update(patch: Partial<Selection>) {
    history.record(patch.from === undefined);
    setSelection({ ...selection, ...patch });
    setNotice("");
  }
  const tasks = useMemo(
    () => [...pendingTasks(project), ...scheduledUnassignedTasks(project)],
    [project],
  );
  const datedIds = useMemo(
    () => new Set(tasks.filter((t) => t.start).map((t) => t.id)),
    [tasks],
  );
  const selectedDated = ids.filter((id) => datedIds.has(id)).length;
  const needsDate = !ids.length
    ? tasks.length > datedIds.size
    : ids.length > selectedDated;
  const plan = useMemo(
    () =>
      review
        ? calculate(
            state,
            project,
            day,
            needsDate ? selection : { ...selection, from: day },
          )
        : null,
    [review, state, project, day, selection, needsDate],
  );
  const total = plan?.changes.size ?? 0;
  const onlyAssign =
    plan?.rows.filter((row) => row.fixed && !row.blocked).length ?? 0;
  const blocked = (plan?.rows.length ?? 0) - total;
  const rows = plan?.rows.filter((r) => !blockedOnly || r.blocked) ?? [];
  const writable = edit && s.resources;
  useLayoutEffect(() => {
    const body = root.current;
    body?.closest("dialog")?.scrollTo(0, 0);
    body?.focus({ preventScroll: true });
  }, [review, blockedOnly, base]);
  const recalc = () => {
    if (!same) return;
    // If another editor scheduled or unscheduled an item, its action has
    // changed. Require a fresh opt-in before moving between the two groups.
    const available = new Set(
      [...pendingTasks(p), ...scheduledUnassignedTasks(p)]
        .filter((t) => !!t.start === datedIds.has(t.id))
        .map((t) => t.id),
    );
    const people = new Set(s.data.people.map((person) => person.id));
    const nextIds = ids.filter((id) => available.has(id));
    const nextMembers = members.filter((id) => people.has(id));
    if (
      ids.length !== nextIds.length ||
      members.length !== nextMembers.length
    ) {
      setReview(false);
      setNotice(
        "部分执行项或成员已不可选。已保留其余选择，请重新核对。" +
          (members.length && !nextMembers.length
            ? "候选成员已全部移除。未排期项可仅安排日期，已有排期保持不变。"
            : ""),
      );
      setSelection({ from, ids: nextIds, members: nextMembers });
    }
    history.clear();
    setBase({ state: s, project: p, day: today() });
    setExpired(false);
    filter(false);
  };
  async function save() {
    if (!writable || !total || !plan || busy || stale || blockedOnly) return;
    if (today() !== day) {
      setExpired(true);
      return;
    }
    const submitted = draftGeneration.current;
    setBusy(true);
    try {
      await change(
        {
          action:
            (onlyAssign === total
              ? "按原排期指派负责人 "
              : members.length
                ? "自动排期并指派 "
                : "自动排期 ") +
            total +
            " 项",
          previewDay: day,
        },
        (data) => {
          const target = data.projects.find((q) => q.id === project.id);
          if (!target) throw Error("项目已删除，请关闭预览。");
          applyPlan(target, plan.changes);
        },
        false,
        undefined,
        {
          reconcile: (confirmed) =>
            confirmed && draftGeneration.current === submitted,
        },
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      wide
      title="自动排期"
      close={() => {
        if (!busy) open();
      }}
    >
      <div className="body autoPlan" ref={root} tabIndex={-1}>
        <div className="autoPlanInfo">
          <div>
            <strong>
              {project.name} · {review ? "核对排期" : "选择排期范围"}
            </strong>
            <small
              aria-live="polite"
              className={
                !review && selectedDated && !members.length
                  ? "autoPlanNeedsOwner"
                  : undefined
              }
            >
              {review
                ? members.length
                  ? "已核对候选成员的技能及全组可用人力。"
                  : "仅为未排期项安排日期，保留原投入曲线。"
                : selectedDated && !members.length
                  ? "请选择候选成员，才能为已有排期指派负责人。"
                  : datedIds.size
                    ? "已有排期只指派负责人，日期和投入不变。"
                    : "不选候选成员时，仅安排日期。"}
              {review && blocked > 0 && "暂不安排的执行项保持不变。"}
            </small>
            {needsDate &&
              validDate(from) &&
              (from < day || from < project.from) && (
                <small>
                  实际起算日不早于 {day > project.from ? day : project.from}。
                </small>
              )}
            {project.freezeUntil && (
              <small>
                冻结至 {project.freezeUntil}，从冻结期结束后开始排期。
              </small>
            )}
          </div>
          {!review && tasks.length > datedIds.size && (
            <label>
              最早开始日期
              <input
                type="date"
                aria-label="最早开始日期"
                min="2000-01-01"
                max="2099-12-31"
                disabled={busy || stale || !needsDate}
                value={from}
                onChange={(e) => update({ from: e.target.value })}
              />
            </label>
          )}
        </div>
        {!writable && <p className="hint">只读 · 可预览，无法保存排期。</p>}
        {notice && (
          <p role="alert" className="autoPlanIssues">
            {notice}
          </p>
        )}
        {!plan ? (
          <>
            {needsDate && !validDate(from) && (
              <p role="alert">请选择有效日期。</p>
            )}
            <AutoPlanPicker
              project={project}
              people={state.data.people}
              tasks={tasks}
              calendar={state.data.calendar}
              ids={ids}
              members={members}
              onTasks={(ids) => update({ ids })}
              onMembers={(members) => update({ members })}
              disabled={busy || stale}
            />
          </>
        ) : (
          <>
            <div className="autoPlanSummary">
              <strong role="status">
                可排期 {total} 项 · 暂不安排 {blocked} 项
              </strong>
              {!!onlyAssign && (
                <small>
                  其中 {onlyAssign} 项仅指派负责人，日期和逐日投入不变。
                </small>
              )}
              {!!blocked && !!total && (
                <button
                  className="plain blue"
                  aria-pressed={blockedOnly}
                  onClick={() => filter(!blockedOnly)}
                >
                  {blockedOnly ? "显示全部" : "只看未安排"}
                </button>
              )}
              {plan.finish && <small>本批预计最晚交付日 · {plan.finish}</small>}
              {!!plan.loads.length && (
                <div className="autoPlanOwners">
                  {plan.loads.map(({ person, days }) => (
                    <span key={person.id}>
                      {person.name} · {days} 人日
                    </span>
                  ))}
                </div>
              )}
            </div>
            {plan.reordered && (
              <p className="autoPlanIssues">
                已按前置依赖和既有排期调整计算顺序。下方按实际计算顺序排列，序号表示原优先级。
              </p>
            )}
            {plan.issues.length > 0 && (
              <details className="autoPlanIssues" open>
                <summary>
                  另有 {plan.issues.length} 条依赖影响，保存前需核对
                </summary>
                {plan.issues.map((text, i) => (
                  <p key={i}>{text}</p>
                ))}
              </details>
            )}
            <ol className="autoPlanRows">
              {rows.map((row) => (
                <li key={row.id} data-auto-task={row.id}>
                  <small>
                    优先级 {row.priority}
                    {row.task.start &&
                      (row.blocked
                        ? " · 原定 " + row.task.start + " 开始"
                        : " · 仅指派负责人")}
                    {row.context && " · " + row.context}
                  </small>
                  <div className="autoPlanHead">
                    <strong>{row.name}</strong>
                    {row.blocked ? (
                      <b>暂不安排</b>
                    ) : (
                      <span>
                        {row.start} <ArrowRight size={14} aria-label="至" />{" "}
                        {row.end}
                      </span>
                    )}
                  </div>
                  {!row.blocked && (
                    <div className="autoPlanAssigned">
                      {row.person
                        ? "负责人 · " +
                          row.person.name +
                          (row.person.role ? "（" + row.person.role + "）" : "")
                        : "未指派"}
                      {row.release && " · 开发准出 " + row.release}
                    </div>
                  )}
                  <p className={row.blocked ? "autoPlanCaution" : ""}>
                    {row.blocked || row.reason}
                  </p>
                  {row.missingIds && (
                    <button
                      className="plain blue autoPlanAdd"
                      disabled={busy || stale}
                      aria-label="补选前置项"
                      onClick={() => {
                        update({ ids: [...ids, ...row.missingIds!] });
                        filter(false);
                        root.current?.closest("dialog")?.scrollTo(0, 0);
                        root.current?.focus({ preventScroll: true });
                      }}
                    >
                      补选前置项 · {row.missingIds.length} 项
                    </button>
                  )}
                  {row.warnings.map((text, i) => (
                    <p className="autoPlanCaution" key={i}>
                      <AlertCircle size={15} />
                      {text}
                    </p>
                  ))}
                  <DailyLoads task={row.task} state={state} row={row} />
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
      <footer className="autoPlanFooter">
        {stale && (
          <div role="alert">
            {same
              ? "计划或日期已更新，请重新计算后再确认。"
              : "当前项目已变化，请关闭后重新进入。"}
          </div>
        )}
        {!review && !stale && (
          <div className="autoPlanStatus">
            <span role="status">
              {ids.length} 项 ·{" "}
              {members.length
                ? members.length + " 名候选成员"
                : selectedDated
                  ? "未选候选成员"
                  : "仅排日期"}
            </span>
            <button
              className="icon"
              aria-label="撤销选择"
              title={"撤销（" + historyKeys.undoLabel + "）"}
              disabled={!history.canUndo}
              onClick={history.undo}
            >
              <Undo2 />
            </button>
            <button
              className="icon"
              aria-label="重做选择"
              title={"重做（" + historyKeys.redoLabel + "）"}
              disabled={!history.canRedo}
              onClick={history.redo}
            >
              <Redo2 />
            </button>
          </div>
        )}
        <button
          className="btn"
          onClick={
            review
              ? () => {
                  filter(false);
                  setReview(false);
                }
              : back
          }
          disabled={busy}
        >
          {review ? "调整选择" : "返回"}
        </button>
        {stale && same && (
          <button className="btn" onClick={recalc} disabled={busy}>
            <RefreshCw size={15} />
            重新计算
          </button>
        )}
        {!review && !stale && (
          <button
            className="primary"
            onClick={() => setReview(true)}
            disabled={!ids.length || (needsDate && !validDate(from))}
          >
            预览排期 <ArrowRight size={16} />
          </button>
        )}
        {blockedOnly && !stale && (
          <button className="btn" onClick={() => filter(false)}>
            核对 {total} 项日期
          </button>
        )}
        {writable && !!total && !blockedOnly && (
          <button className="primary" onClick={save} disabled={busy || stale}>
            确认排期 {total} 项
          </button>
        )}
      </footer>
    </Dialog>
  );
}
