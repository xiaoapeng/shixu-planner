import { memberLabels } from "../domain/names";
import { useMemo, useState } from "react";
import { projectBaseline, baselineNode } from "../domain/baselines";
import { varianceLabel } from "../domain/timeline";
import {
  analyze,
  forecastDue,
  compareDue,
  type Project,
  type Task,
  type State,
  type Data,
} from "../domain/plan";
import { reviewCascade, type DependencyRisk } from "../domain/dependencies";
import { ArrowRight, AlertTriangle, GitBranch } from "lucide-react";
import { Dialog, usePlan } from "./common";

export type Review = {
  action: string;
  data: Data;
  issues: string[];
  overruns: string[];
  day: string;
  decide: (selection: Map<string, string> | null) => void;
};
function advice(row: DependencyRisk) {
  const why = row.blocked;
  if (why.includes("只读")) return "请联系有项目编辑权限的成员调整。";
  if (why.includes("锁定") || why.includes("冻结"))
    return "保留受保护投入，或先核对保护范围。";
  if (why.includes("已完成")) return "核对实际完成日与依赖类型。";
  if (why.includes("本项未排期")) return "请先估算工作量或填写排期日期。";
  if (row.resourceDays > 0)
    return "可取消避开人力冲突，预览按依赖顺延的排期和超载情况。";
  if (why.includes("阶段截止")) return "请调整前置项或阶段截止。";
  if (why.includes("前置")) return "请检查上游排期、依赖类型和间隔。";
  return "请调整可用人力或核对排期范围。";
}

export function explainDependency(row: DependencyRisk) {
  const why = row.cause;
  if (!why) return "按本次选择调整";
  const { source, target, type, lag } = why.rule;
  const name =
    (source.project.id === row.project.id ? "" : source.project.name + " / ") +
    (source.phase ? "阶段 · " : "") +
    source.name;
  const prefix =
    target.id === row.task.id ? "" : "继承「" + target.name + "」的要求，";
  if (!why.date) return prefix + "请先核对「" + name + "」的排期。";
  const event = source.phase
    ? type[0] === "S"
      ? "开始"
      : "结束"
    : type[0] === "S"
      ? "开工"
      : why.rule.gate
        ? "开发准出"
        : "完成";
  const required = type[1] === "S" ? "开工" : "完成";
  return (
    prefix +
    "「" +
    name +
    "」于 " +
    why.event +
    " " +
    event +
    (lag ? "，再间隔 " + lag + " 个工作日" : "") +
    "，本项" +
    required +
    "不能早于 " +
    why.date +
    "。"
  );
}

// The forecast follows the current working calendar, but variances are
// measured against the working calendar of each project's selected snapshot.
export function baselineComparison(
  state: State,
  project: Project,
  task: Task,
  end: string,
  release: string,
) {
  const base = projectBaseline(state, project);
  const node = baselineNode(base, task.id);
  if (!base || !node) return [];
  const label =
    (project.review?.original === base.revision ? "立项" : "批准") +
    " V" +
    base.revision;
  const gates = [
    ...(task.delivery && node.release
      ? [
          {
            name: "准出",
            baseline: node.release,
            due: task.delivery.actual || release,
          },
        ]
      : []),
    ...(node.due
      ? [{ name: "交付", baseline: node.due, due: forecastDue(task, end) }]
      : []),
  ];
  return gates.flatMap(({ name, baseline, due }) => {
    if (!due) return [];
    const comparison = compareDue(baseline, due, base.calendar);
    return [
      {
        late: (comparison.delta ?? 0) > 0,
        laterDate: due > baseline,
        text:
          label +
          " · " +
          name +
          "基线 " +
          baseline +
          " · " +
          varianceLabel(comparison),
      },
    ];
  });
}
export function impactWarnings(state: State, row: DependencyRisk) {
  return baselineComparison(
    state,
    row.project,
    row.task,
    row.projected,
    row.projectedRelease,
  ).filter((x) => x.laterDate);
}

export function ImpactList({
  rows,
  data,
}: {
  rows: DependencyRisk[];
  data: Data;
}) {
  const { s } = usePlan();
  const people = memberLabels(data.people);
  return (
    <div className="impactList">
      {rows.map((r, i) => {
        const { task, project, projected, due, blocked } = r;
        const delay = r.dependencyDays + r.resourceDays;
        return (
          <article
            key={task.id}
            className="impactStep"
            data-blocked={!!blocked}
          >
            <span className="impactNumber">{i + 1}</span>
            <div className="impactTitle">
              <strong>{task.name}</strong>
              <span>
                {blocked
                  ? "需处理"
                  : delay
                    ? "顺延 " + delay + " 工作日"
                    : "调整日期"}
              </span>
            </div>
            <p>
              {project.name} · {people.get(task.owner) ?? "未指派"}
            </p>
            <p className="impactCause">{explainDependency(r)}</p>
            {blocked ? (
              <>
                <p className="impactStop">
                  <AlertTriangle size={14} /> <b>{blocked}</b> {advice(r)}
                </p>
                {r.wait && <p>{r.wait}</p>}
              </>
            ) : (
              <>
                {task.delivery && r.release !== r.projectedRelease && (
                  <div className="impactDates">
                    <span>准出</span>
                    <time>{r.release}</time>
                    <ArrowRight size={15} />
                    <time>{r.projectedRelease}</time>
                  </div>
                )}
                <div className="impactDates">
                  <span>{task.delivery ? "完整交付" : "交期"}</span>
                  <time>{due}</time>
                  <ArrowRight size={15} />
                  <time>{projected}</time>
                </div>
                <div className="impactWait">
                  <span>依赖等待 {r.dependencyDays} 工作日</span>
                  {r.resourceDays > 0 && (
                    <span>人力等待 {r.resourceDays} 工作日</span>
                  )}
                </div>
                {r.wait && <p>{r.wait}</p>}
                {impactWarnings(s, r).map(({ text, late }) => (
                  <p key={text} className={late ? "red" : ""}>
                    {text}
                  </p>
                ))}
                {projected > project.to && (
                  <p className="red">超出项目结束日 {project.to}</p>
                )}
                {r.marks
                  .filter((m) => projected > m.date)
                  .map((m, j) => (
                    <p key={j} className="red">
                      晚于{m.name} {m.date}
                    </p>
                  ))}
              </>
            )}
          </article>
        );
      })}
    </div>
  );
}
export function ImpactDialog({ review }: { review: Review }) {
  const { s, m: before } = usePlan();
  const { data, issues: others, overruns: over, day, decide } = review;
  function deadlineLine(text: string, i: number) {
    return (
      <p key={i}>
        {text.split(/(\d{4}-\d{2}-\d{2})/).map((v, n) =>
          n % 2 ? (
            <time key={n} style={{ whiteSpace: "nowrap" }}>
              {v}
            </time>
          ) : (
            v
          ),
        )}
      </p>
    );
  }
  const [keep, keepOriginal] = useState(false);
  const [avoid, setAvoid] = useState(true);
  const impact = useMemo(
    () =>
      reviewCascade(
        s.data,
        data,
        day,
        avoid,
        s.me.manager ? undefined : s.me.projects,
      ),
    [s, data, day, avoid],
  );
  const rows = [...impact.rows.values()].filter((r) => r.inScope);
  const blocked = rows.filter((r) => r.blocked);
  const ready = impact.changes.size;
  const conflicts = useMemo(() => {
    const proposed = structuredClone(data);
    const model = analyze(proposed);
    for (const [id, start] of impact.changes)
      model.items.get(id)!.task.start = start;
    return [model.conflicts.length, analyze(proposed).conflicts.length];
  }, [data, impact]);
  const back = () => decide(null);
  const flexible = !!ready && !blocked.length;
  const move = flexible && !keep;
  const count = new Set(rows.map((r) => r.project.id)).size;
  const people = new Set(rows.map((r) => r.task.owner).filter(Boolean)).size;
  const missed = rows.filter(
    (r) =>
      r.projected &&
      (r.projected > r.project.to ||
        impactWarnings(s, r).some((x) => x.late) ||
        r.marks.some((m) => m.date < r.projected)),
  ).length;

  const original = useMemo(() => {
    const next = analyze(data);
    return [...next.items.values()].flatMap((i) => {
      const first = before.items.get(i.task.id);
      if (!first) return [];
      const a = forecastDue(first.task, first.end),
        b = forecastDue(i.task, i.end);
      const releaseBefore = first.task.delivery?.actual || first.release;
      const releaseAfter = i.task.delivery?.actual || i.release;
      const releaseChange =
        releaseBefore !== releaseAfter
          ? [
              i.task.name +
                " · 开发准出 " +
                (releaseBefore || "待定") +
                " → " +
                (releaseAfter || "待定"),
            ]
          : [];
      if (
        a === b &&
        (first.slots[0]?.day || first.start) === (i.slots[0]?.day || i.start)
      )
        return releaseChange;
      return [
        ...releaseChange,
        i.task.name +
          " · " +
          (a === b ? "开工" : "交期") +
          " " +
          ((a === b ? first.slots[0]?.day || first.start : a) || "未排期") +
          " → " +
          ((a === b ? i.slots[0]?.day || i.start : b) || "未排期"),
      ];
    });
  }, [data, before]);
  return (
    <Dialog title="核对依赖影响" close={back} wide>
      <div className="body riskDialog impact">
        <div className="impactSummary">
          <div>
            <GitBranch size={18} />
            <b>{review.action}</b>
          </div>
          {original.slice(0, 3).map((t, i) => (
            <p key={i}>{t}</p>
          ))}
          {original.length > 3 && (
            <details>
              <summary>另有 {original.length - 3} 项日期变化</summary>
              {original.slice(3).map((t, i) => (
                <p key={i}>{t}</p>
              ))}
            </details>
          )}
          <p>
            {rows.length
              ? "影响 " +
                count +
                " 个项目、" +
                people +
                " 位负责人。" +
                ready +
                " 项可顺延，" +
                blocked.length +
                " 项需处理。"
              : over.length
                ? "本次修改将保留以下阶段截止风险，其他日期不变。"
                : "继承关系发生变化，无需额外改期。"}
          </p>
        </div>
        {over.length > 0 && (
          <div className="impactStop">
            <strong>超过阶段截止 · {over.length} 项</strong>
            {over.slice(0, 3).map(deadlineLine)}
            {over.length > 3 && (
              <details>
                <summary>查看其余 {over.length - 3} 项</summary>
                {over.slice(3).map(deadlineLine)}
              </details>
            )}
          </div>
        )}
        {flexible ? (
          <div
            className="impactChoices"
            role="radiogroup"
            aria-label="保存方式"
          >
            <label className="check">
              <input
                type="radio"
                name="impact"
                checked={move}
                onChange={() => keepOriginal(false)}
              />
              <span>
                <b>同时顺延 {ready} 项</b>
                <small>按下方日期调整，负责人不变</small>
              </span>
            </label>
            <label className="check">
              <input
                type="radio"
                name="impact"
                checked={!move}
                onChange={() => keepOriginal(true)}
              />
              <span>
                <b>仅保存原修改</b>
                <small>其他排期保持不变，依赖风险仍然存在</small>
              </span>
            </label>
          </div>
        ) : (
          !!blocked.length && (
            <div className="impactStop">
              <strong>当前无法同时顺延</strong>
              <p>
                请先处理以下受阻项。若仅保存本次修改，其他排期保持不变，相关风险仍然存在。
              </p>
            </div>
          )
        )}
        {(ready > 0 ||
          rows.some(
            (r) => r.resourceDays > 0 || r.wait || r.blocked.includes("人力"),
          )) && (
          <label className="check">
            <input
              type="checkbox"
              checked={avoid}
              onChange={(e) => setAvoid(e.target.checked)}
            />
            顺延时避开全组人力冲突
          </label>
        )}
        {!!rows.length && (
          <div className="impactSub">
            <b>{move ? "确认后将调整" : "顺延预览 · 不会写入"}</b>
            <span>
              全组超载 {before.conflicts.length} → {conflicts[move ? 1 : 0]}{" "}
              人次
            </span>
          </div>
        )}
        {move && !!missed && (
          <p className="impactStop">
            顺延后有 {missed} 项晚于基线、里程碑或项目结束日。
          </p>
        )}
        <ImpactList rows={rows} data={data} />
        {!!others.length && (
          <details className="riskGuide" open={!rows.length}>
            <summary>查看本次触发的 {others.length} 处变化</summary>
            {others.map((issue, i) => (
              <p key={i}>{issue}</p>
            ))}
          </details>
        )}
      </div>
      <footer className="impactActions">
        <p role="status">
          {move
            ? "本次修改与 " + ready + " 项顺延将一并保存，可整批撤销。"
            : rows.length
              ? "仅保存本次修改，保留日期风险。"
              : "保存本次修改，不调整其他日期。"}
        </p>
        <button type="button" className="btn" onClick={back}>
          返回调整
        </button>
        <button
          type="button"
          className={move || !rows.length ? "primary push" : "btn push"}
          onClick={() => decide(move ? impact.changes : new Map())}
        >
          {move
            ? "保存并顺延 " + ready + " 项"
            : rows.length
              ? "保留风险并保存"
              : "仅保存原修改"}
        </button>
      </footer>
    </Dialog>
  );
}
