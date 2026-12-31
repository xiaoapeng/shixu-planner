import { memberLabels, pathLabeler } from "../domain/names";
import { useMemo, useState } from "react";
import { projectBaseline, baselineNode } from "../domain/baselines";
import { varianceLabel } from "../domain/timeline";
import {
  analyze,
  workdayDelta,
  forecastDue,
  compareDue,
  type Project,
  type Task,
  type State,
  type Data,
} from "../domain/plan";
import { reviewCascade, type DependencyRisk } from "../domain/dependencies";
import { dependencyGraph, type Graph, type Source } from "../domain/relations";
import { ArrowRight, AlertTriangle, GitBranch } from "lucide-react";
import { Dialog, usePlan } from "./common";
import { distinguishSources, milestoneLabels } from "./taskLabels";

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

export function explainDependency(
  row: DependencyRisk,
  distinguish?: (node: Source, crossProject: boolean) => string | undefined,
) {
  const why = row.cause;
  if (!why) return "按本次选择调整";
  const { source, target, type, lag } = why.rule;
  const crossProject = source.project.id !== row.project.id;
  const name =
    distinguish?.(source, crossProject) ??
    (crossProject ? source.project.name + " / " : "") +
      (source.phase ? "阶段 · " : "") +
      source.name;
  const prefix =
    target.id === row.task.id
      ? ""
      : "继承「" +
        (distinguish?.(target, crossProject) ?? target.name) +
        "」的要求，";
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

// Resolve names before narrowing the plan to the rows that will move.
function impactLabels(graph: Graph, projects: Project[]) {
  // Calendar changes can also move public reservations. These participate
  // in the workload preview but are never nodes in the dependency graph.
  const overheads = new Map<
    string,
    { id: string; name: string; path: string }
  >();
  for (const p of projects)
    for (const { id, name } of p.overheads ?? [])
      overheads.set(id, { id, name, path: p.name + " / 公共投入 / " + name });
  const label = pathLabeler([...graph.sources.values(), ...overheads.values()]);
  return {
    task(id: string) {
      const { name, path, repeated } = label(graph.nodes.get(id)!);
      return { title: repeated ? path : name, path, repeated };
    },
    overhead: (id: string) => label(overheads.get(id)!).path,
    source: distinguishSources(label),
  };
}

export function ImpactList({
  rows,
  data,
  markLabel,
  labels,
}: {
  rows: DependencyRisk[];
  data: Data;
  markLabel: (id: string) => string;
  labels?: ReturnType<typeof impactLabels>;
}) {
  const { s } = usePlan();
  const people = memberLabels(data.people);
  const names = useMemo(
    () => labels ?? impactLabels(dependencyGraph(data.projects), data.projects),
    [labels, data.projects],
  );
  return (
    <div className="impactList">
      {rows.map((r, i) => {
        const { task, project, projected, due, blocked } = r;
        const name = names.task(task.id);
        const delay = r.dependencyDays + r.resourceDays;
        return (
          <article
            key={task.id}
            className="impactStep"
            data-blocked={!!blocked}
          >
            <span className="impactNumber">{i + 1}</span>
            <div className="impactTitle">
              <strong>{name.title}</strong>
              <span>
                {blocked
                  ? "需处理"
                  : delay
                    ? "顺延 " + delay + " 工作日"
                    : "调整日期"}
              </span>
            </div>
            <p>
              {!name.repeated && project.name + " · "}
              {people.get(task.owner) ?? "未指派"}
            </p>
            <p className="impactCause">{explainDependency(r, names.source)}</p>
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
                  .map((m) => (
                    <p key={m.id} className="red">
                      晚于{markLabel(m.id)}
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
  const markLabel = useMemo(
    () => milestoneLabels(data.projects.flatMap((p) => p.marks)),
    [data.projects],
  );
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
  const [chosen, setChosen] = useState(false);
  function selectPlan(value: boolean) {
    setAvoid(value);
    setChosen(true);
    keepOriginal(false);
  }
  const calendarEdit = useMemo(
    () => JSON.stringify(data.calendar) !== JSON.stringify(s.data.calendar),
    [data.calendar, s.data.calendar],
  );
  const singleAvoid = calendarEdit || avoid;
  const alternatives = useMemo(() => {
    function option(avoidPeople: boolean) {
      const impact = reviewCascade(
        s.data,
        data,
        day,
        avoidPeople,
        s.me.manager ? undefined : s.me.projects,
      );
      const rows = [...impact.rows.values()].filter((r) => r.inScope);
      const applied = rows.filter((r) => impact.changes.has(r.task.id));
      const blocked = rows.filter((r) => r.blocked);
      const projected = structuredClone(data);
      const model = analyze(projected);
      for (const [id, start] of impact.changes)
        model.items.get(id)!.task.start = start;
      const conflicts = [
        model.conflicts.length,
        impact.changes.size
          ? analyze(projected).conflicts.length
          : model.conflicts.length,
      ];
      const count = new Set(rows.map((r) => r.project.id)).size;
      const people = new Set(rows.map((r) => r.task.owner).filter(Boolean))
        .size;
      const missed = applied.filter(
        (r) =>
          r.projected &&
          (r.projected > r.project.to ||
            impactWarnings(s, r).some((x) => x.late) ||
            r.marks.some((m) => m.date < r.projected)),
      ).length;
      const longest = applied.reduce(
        (n, r) => Math.max(n, r.resourceDays + r.dependencyDays),
        0,
      );
      let crossing;
      for (const r of applied) {
        crossing = r.marks.find((m) => r.due <= m.date && m.date < r.projected);
        if (crossing) break;
      }
      return {
        avoidPeople,
        impact,
        rows,
        blocked,
        applied,
        conflicts,
        count,
        people,
        missed,
        longest,
        crossing,
      };
    }
    // Only compute both forecasts for a calendar change. Other dialogs
    // follow the user's existing choice and need a single simulation.
    return calendarEdit ? [option(true), option(false)] : [option(singleAvoid)];
  }, [s, data, day, calendarEdit, singleAvoid]);
  const selected = alternatives.find((o) => o.avoidPeople === avoid)!;
  const { impact, rows, blocked, conflicts, count, people, missed, crossing } =
    selected;
  const labels = useMemo(
    () => impactLabels(alternatives[0].impact.graph, data.projects),
    [alternatives, data.projects],
  );
  const ready = impact.changes.size;
  const back = () => decide(null);
  const flexible = !!ready && !blocked.length;
  const move = flexible && !keep;
  const compare =
    calendarEdit &&
    alternatives.some((o) => o.applied.length || o.blocked.length);
  const confirmOption = compare && move && crossing && !chosen;
  // Use the same delivery in both columns, including when one plan
  // leaves it untouched. Break ties by number of incoming constraints.
  const last = compare
    ? alternatives
        .flatMap((o) => o.applied)
        .sort(
          (a, b) =>
            b.projected.localeCompare(a.projected) ||
            b.rules.length - a.rules.length,
        )[0]
    : undefined;
  const original = useMemo(() => {
    const next = analyze(data);
    return [...next.items.values()].flatMap((i) => {
      const first = before.items.get(i.task.id);
      if (!first) return [];
      if (i.overhead) {
        const changes: string[] = [];
        const start = first.slots[0]?.day;
        const nextStart = i.slots[0]?.day;
        const end = first.slots.at(-1)?.day;
        const nextEnd = i.slots.at(-1)?.day;
        if (!start || !nextStart) {
          if (start !== nextStart)
            changes.push((start || "无投入") + " → " + (nextStart || "无投入"));
        } else {
          if (start !== nextStart)
            changes.push("首次投入 " + start + " → " + nextStart);
          if (end !== nextEnd)
            changes.push("末次投入 " + end + " → " + nextEnd);
        }
        // An interior holiday can change the load without moving either end.
        // A fixed budget without a working day has no scheduled load.
        const from = start ? first.task.days : 0;
        const to = nextStart ? i.task.days : 0;
        if (from !== to) changes.push(from + " 人日 → " + to + " 人日");
        if (!changes.length) return [];
        return [labels.overhead(i.overhead.id) + " · " + changes.join(" · ")];
      }
      const a = forecastDue(first.task, first.end),
        b = forecastDue(i.task, i.end);
      const releaseBefore = first.task.delivery?.actual || first.release;
      const releaseAfter = i.task.delivery?.actual || i.release;
      const releaseChange =
        releaseBefore !== releaseAfter
          ? [
              labels.task(i.task.id).title +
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
        labels.task(i.task.id).title +
          " · " +
          (a === b ? "开工" : "交期") +
          " " +
          ((a === b ? first.slots[0]?.day || first.start : a) || "未排期") +
          " → " +
          ((a === b ? i.slots[0]?.day || i.start : b) || "未排期"),
      ];
    });
  }, [data, before, labels]);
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
              <summary>查看其余 {original.length - 3} 条变化</summary>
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
        {compare && (
          <div
            className="impactCompare"
            role="group"
            aria-label="比较日历顺延方案"
          >
            {alternatives.map((o) => {
              const same = last && o.impact.rows.get(last.task.id);
              const due =
                same && o.impact.changes.has(same.task.id)
                  ? same.projected
                  : last?.due;
              return (
                <button
                  type="button"
                  key={String(o.avoidPeople)}
                  aria-pressed={avoid === o.avoidPeople && !keep}
                  onClick={() => selectPlan(o.avoidPeople)}
                >
                  <strong>
                    {o.avoidPeople ? "避开全组冲突" : "仅按依赖顺延"}
                    {avoid === o.avoidPeople && !keep
                      ? chosen
                        ? " · 已选"
                        : " · 预览"
                      : ""}
                  </strong>
                  {last && due && (
                    <span>
                      {labels.task(last.task.id).path}
                      <br />
                      {last.due} → <b>{due}</b>（
                      {workdayDelta(last.due, due, data.calendar)} 工作日）
                    </span>
                  )}
                  <span>
                    {o.count} 个项目 · {o.people} 人 · {o.applied.length} 项顺延
                  </span>
                  <span>
                    最长 {o.longest} 工作日 · {o.missed} 项超期
                  </span>
                  <span>
                    全组超载 {before.conflicts.length} → {o.conflicts[1]} 人次
                  </span>
                  {!!o.blocked.length && (
                    <b className="red">
                      {o.blocked.length} 项受阻，无法整批顺延
                    </b>
                  )}
                </button>
              );
            })}
          </div>
        )}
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
                onChange={() => selectPlan(avoid)}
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
              onChange={(e) => {
                setAvoid(e.target.checked);
                setChosen(true);
              }}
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
        <ImpactList
          rows={rows}
          data={data}
          markLabel={markLabel}
          labels={labels}
        />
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
          {confirmOption
            ? "顺延会跨过「" +
              markLabel(crossing.id) +
              "」。请先点选上方方案，或仅保存原修改。"
            : move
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
          disabled={!!confirmOption}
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
