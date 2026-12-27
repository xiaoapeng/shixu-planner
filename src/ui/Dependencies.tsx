import { phaseRangeProblem } from "../domain/phaseBand";
import { confirmDiscard } from "./discard";
import { taskMeasure, taskOwner } from "./taskLabels";
import { explainDependency, impactWarnings } from "./Impact";
import { FeatureLink, useDialogDestination } from "./FeaturePeek";
import { useMemo, useState } from "react";
import { ArrowRight, Diamond, LockKeyhole, X } from "lucide-react";
import { analyze, containers, type Task } from "../domain/plan";
import { today } from "../runtime";
import {
  groupSchedule,
  previewCascade,
  type DependencyRisk,
} from "../domain/dependencies";
import { Context, Dialog, ErrorLine, Select, usePlan } from "./common";
import "./Dependencies.css";

function buffer(row: DependencyRisk) {
  return row.slack === null
    ? "缓冲待定"
    : row.slack < 0
      ? "超期 " + -row.slack + " 工作日"
      : "缓冲 " + row.slack + " 工作日";
}

import {
  draftProjects,
  relationLabels,
  type Node,
  type Source,
} from "../domain/relations";
import type { Feature, DependencyType, Predecessor } from "../domain/plan";
import { indexTree } from "../domain/tree";
import { useDraft, DraftReview } from "./DraftReview";
import { ListTree, ChevronRight, ChevronDown } from "lucide-react";
import { RelationLink, DeadlineLink, type Inspect } from "./RelationLink";
import { PhaseFields } from "./PhaseFields";
export function DependencyFields<T extends Feature | Task>({
  task,
  update,
  can,
  parent,
  inspect,
  focus,
  autoSchedule,
  active = true,
}: {
  active?: boolean;
  autoSchedule?: () => void;
  inspect?: Inspect;
  focus?: string | null;
  task: T;
  update: (t: T) => void;
  can: boolean;
  parent: string;
}) {
  const { s, p, m } = usePlan();
  const [picker, toggle] = useState(false),
    [search, query] = useState(""),
    [closed, fold] = useState<string[]>([]);
  const [projectId, filter] = useState("");
  const project = s.data.projects.some((q) => q.id === projectId)
    ? projectId
    : "";
  const allEdges = task.predecessors ?? [];
  const now = today();
  const forecast = useMemo(() => {
    if (!active) return null;
    try {
      const projects = draftProjects(s.data.projects, p, task, parent);
      const preview = previewCascade(
        { ...s.data, projects },
        projects.find((x) => x.id === p.id)!,
        {
          today: now,
          edit: can,
          editable: s.me.manager ? undefined : s.me.projects,
          root: task.id,
          delay: 0,
          avoid: false,
        },
      );
      return {
        ...preview,
        deadlines: preview.graph.deadlines(task.id, s.data.calendar),
      };
    } catch (e) {
      return e instanceof Error ? e.message : "请核对依赖关系";
    }
  }, [active, s.data, s.me, p, task, parent, now, can]);
  const forecastError = typeof forecast === "string" ? forecast : "";
  const plan = typeof forecast === "string" ? null : forecast;
  // An incomplete lag or a temporarily invalid draft must not prevent
  // inspection of a saved feature. Only use the draft to validate choices.
  const lookup = useMemo(
    () => (active ? (plan ?? groupSchedule(s.data)) : null),
    [active, plan, s.data],
  );
  if (!lookup || !s.planning) return null;
  const graph = plan?.graph;
  const node = graph?.nodes.get(task.id);
  const reachable = graph?.successors(task.id);
  const edges = allEdges.filter((e) => !lookup.graph.sources.get(e.id)?.phase);
  const selected = new Set(edges.map((e) => e.id));
  const choices = [...(graph?.nodes.values() ?? [])].filter(
    (n) => n.id !== task.id,
  );
  const inherited = lookup.graph
    .rules(task.id)
    .filter((e) => e.target.id !== task.id && !e.source.phase);
  const downstream = lookup.graph
    .lineage(task.id)
    .flatMap((n) => lookup.graph.outgoing.get(n.id) ?? []);
  const children = new Set(node?.leaves.map((t) => t.id));
  const rows = [...(plan?.rows.values() ?? [])].filter((r) => r.inScope);
  const affected = rows.filter(
    (r) =>
      (r.blocked || r.due !== r.projected) &&
      !(
        r.blocked === "本项未排期" &&
        r.rules.every((e) => e.source.phase && e.target.id === r.task.id)
      ),
  );
  const own = rows.filter((r) => children.has(r.task.id));
  const row = plan?.rows.get(task.id);
  const date = plan?.dates.get(task.id);
  const clean = search.trim().toLowerCase();
  const matches = choices.filter(
    (n) =>
      (!project || n.project.id === project) &&
      (!clean
        ? n.parentId === task.id ||
          !graph
            ?.lineage(n.id)
            .slice(1)
            .some((a) => closed.includes(a.id))
        : (n.path + " " + n.kind + " " + n.id).toLowerCase().includes(clean)),
  );
  const reason = (n: Source) =>
    graph?.relatives(task.id, n.id)
      ? "上下级不能互设依赖"
      : reachable?.has(n.id)
        ? "将形成循环依赖"
        : !s.dependencyTree && (n.feature || n.project.id !== p.id)
          ? "需升级服务"
          : "";
  const setEdges = (v: Predecessor[]) =>
    update({ ...task, predecessors: v.length ? v : undefined });
  function choose(id: string) {
    if (selected.has(id)) setEdges(allEdges.filter((e) => e.id !== id));
    else {
      const source = graph?.nodes.get(id);
      if (source && !reason(source)) setEdges([...allEdges, { id, lag: 0 }]);
    }
  }
  function patch(id: string, delta: Partial<Predecessor>) {
    setEdges(allEdges.map((e) => (e.id === id ? { ...e, ...delta } : e)));
  }
  const cards = edges.map(({ id, lag, type = "FS", gate }) => {
    const source = lookup.graph.sources.get(id),
      name =
        source?.name ??
        s.data.projects
          .flatMap((q) => [
            ...q.features,
            ...containers(q).flatMap((x) => x.tasks),
          ])
          .find((n) => n.id === id)?.name ??
        id;
    const event = lookup.dates.get(id);
    return (
      <div className={"relEdge" + (focus === id ? " relFocused" : "")} key={id}>
        <div className="relHead">
          <span>
            {source ? <FeatureLink node={source} /> : <b>{name}</b>}
            <small>
              {source?.path ?? "请核对前置项"}
              <span className="relWhen">
                {eventLabel(type, event, source, gate)}
              </span>
            </small>
          </span>
          {can && (
            <button
              className="icon tiny"
              type="button"
              aria-label={"移除前置项" + name}
              onClick={() => choose(id)}
            >
              <X />
            </button>
          )}
        </div>
        <div className="relParams">
          <Select
            aria-label={name + "依赖类型"}
            value={type}
            disabled={!can || !s.dependencyTree}
            onChange={(e) =>
              patch(id, {
                type: e.target.value as DependencyType,
                gate: e.target.value.startsWith("S") ? undefined : gate,
              })
            }
          >
            {Object.entries(relationLabels).map(([v, label]) => (
              <option key={v} value={v}>
                {v} · {label}
              </option>
            ))}
          </Select>
          <input
            aria-label={name + "间隔工作日"}
            type="number"
            required
            min={0}
            max={365}
            step={1}
            disabled={!can}
            value={Number.isNaN(lag) ? "" : lag}
            onChange={(e) => patch(id, { lag: e.target.valueAsNumber })}
          />
          工作日
        </div>
        {s.dualDelivery &&
          type[0] === "F" &&
          (gate || source?.leaves.some((t) => t.delivery)) && (
            <label>
              依赖节点
              <Select
                aria-label={name + "依赖节点"}
                value={gate || ""}
                disabled={!can}
                onChange={(e) =>
                  patch(id, {
                    gate: e.target.value === "release" ? "release" : undefined,
                  })
                }
              >
                <option value="">完整交付 · {event?.due || "待排期"}</option>
                <option value="release">
                  开发准出 · {event?.release || "待排期"}
                </option>
              </Select>
            </label>
          )}
        <small>
          {type[0] === "S"
            ? "前置项开始"
            : gate
              ? "前置项开发准出"
              : "前置项全部完成"}
          {type === "FS" ? "的下一工作日" : "当日"}起
          {lag ? "再间隔 " + lag + " 个工作日" : ""}，本项才可
          {type[1] === "S" ? "开工" : "完成"}。
        </small>
      </div>
    );
  });
  return (
    <section className="dependencyFields">
      {cards.find((_, i) => edges[i].id === focus)}
      {inspect && s.phaseDependencies && (
        <PhaseFields
          task={task}
          update={update}
          can={can}
          parent={parent}
          inspect={inspect}
          due={date?.due}
          graph={lookup.graph}
        />
      )}
      {inspect && !("tasks" in task) && (
        <label className="check">
          <input
            type="checkbox"
            checked={!!task.locked}
            disabled={!can}
            onChange={(e) =>
              update({ ...task, locked: e.target.checked || undefined })
            }
          />
          锁定排期
        </label>
      )}
      {inspect && m.items.get(task.id)?.task.locked && (
        <small>调整投入、日期或负责人前，请先解除锁定并单独保存。</small>
      )}
      {p.freezeUntil && <small>项目已冻结至 {p.freezeUntil}（含）</small>}
      {inspect && "tasks" in task && (
        <small>本级约束适用于所有下级执行项，包括新增和移入的执行项。</small>
      )}
      <label className={focus === "" ? "relFocused" : undefined}>
        关联里程碑
        <Select
          disabled={!can}
          value={task.milestoneId ?? ""}
          onChange={(e) =>
            update({ ...task, milestoneId: e.target.value || undefined })
          }
        >
          <option value="">未关联</option>
          {task.milestoneId &&
            !p.marks.some((m) => m.id === task.milestoneId) && (
              <option value={task.milestoneId} disabled>
                已移除，请重新选择
              </option>
            )}
          {p.marks.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name} · {x.date}
            </option>
          ))}
        </Select>
      </label>
      <div className="relHead">
        <strong>前置依赖 · {edges.length} 项</strong>
        {can && (
          <button
            type="button"
            className="plain blue"
            aria-expanded={picker}
            onClick={() => toggle(!picker)}
          >
            <ListTree />
            {picker ? "完成选择" : "按树多选"}
          </button>
        )}
      </div>
      {can && !picker && (
        <Select
          aria-label="添加前置项"
          value=""
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">＋ 添加前置项</option>
          <optgroup label="特性">
            {choices
              .filter((n) => !selected.has(n.id))
              .map((n) => (
                <option key={n.id} value={n.id} disabled={!!reason(n)}>
                  {n.path} · {reason(n) || n.kind}
                </option>
              ))}
          </optgroup>
        </Select>
      )}
      {can && picker && (
        <div className="relPicker">
          <input
            type="search"
            placeholder="搜索特性、路径或编号"
            aria-label="搜索前置项"
            value={search}
            onChange={(e) => query(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
          />
          <Select
            aria-label="筛选依赖项目"
            value={project}
            onChange={(e) => filter(e.target.value)}
          >
            <option value="">全组项目</option>
            {s.data.projects.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </Select>
          <div className="relTree">
            {!matches.length && <small>暂无匹配的特性</small>}
            {matches.map((n, i) => {
              const why = reason(n),
                collapsed = closed.includes(n.id);
              return (
                <div key={n.id}>
                  {n.project.id !== matches[i - 1]?.project.id && (
                    <strong>{n.project.name}</strong>
                  )}
                  <div
                    className="relPick"
                    style={{
                      paddingLeft: clean ? 0 : Math.min(n.depth, 5) * 12,
                    }}
                  >
                    {n.children.length && !clean ? (
                      <button
                        type="button"
                        className="icon tiny"
                        aria-label={(collapsed ? "展开" : "折叠") + n.name}
                        aria-expanded={!collapsed}
                        onClick={() =>
                          fold(
                            collapsed
                              ? closed.filter((id) => id !== n.id)
                              : [...closed, n.id],
                          )
                        }
                      >
                        {collapsed ? <ChevronRight /> : <ChevronDown />}
                      </button>
                    ) : (
                      <span />
                    )}
                    <label className="check">
                      <input
                        type="checkbox"
                        aria-label={n.path}
                        disabled={!!why}
                        checked={selected.has(n.id)}
                        onChange={() => choose(n.id)}
                      />
                      <span>
                        {n.name}{" "}
                        <small>
                          {n.kind}
                          {n.feature ? " · 汇总" : ""}
                        </small>
                        <small>
                          {why ||
                            (clean || n.depth > 5
                              ? n.path
                              : plan?.dates.get(n.id)?.due || "排期不完整")}
                        </small>
                      </span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {cards.filter((_, i) => edges[i].id !== focus)}
      {forecastError && <ErrorLine text={forecastError} />}
      {!!inherited.length && (
        <div className="relInherited">
          <b>继承自上级</b>
          {inherited.map((r) => (
            <RelationLink
              key={JSON.stringify([r.target.id, r.id])}
              inspect={inspect}
              node={r.target}
              predecessor={r.id}
              feature={r.source}
              name={r.source.path}
              text={describe(r)}
              when={eventLabel(
                r.type,
                lookup.dates.get(r.id),
                r.source,
                r.gate,
              )}
            />
          ))}
        </div>
      )}
      {lookup.graph
        .lineage(task.id)
        .slice(1)
        .map((n) => {
          const mark = p.marks.find((m) => m.id === n.value.milestoneId);
          return (
            mark && (
              <div key={n.id} className="relInherited">
                <b>继承的里程碑</b>
                <RelationLink
                  inspect={inspect}
                  node={n}
                  predecessor=""
                  name={mark.name}
                  text={"目标交期 " + mark.date}
                />
              </div>
            )
          );
        })}
      {!!downstream.length && (
        <details className="relInherited">
          <summary>后续依赖 · {downstream.length} 项</summary>
          {downstream.map((r) => (
            <RelationLink
              key={JSON.stringify([r.source.id, r.target.id])}
              inspect={inspect}
              node={r.target}
              predecessor={r.source.id}
              feature={r.target}
              name={r.target.path}
              text={
                describe(r) +
                (r.source.id === task.id
                  ? ""
                  : " · 通过「" + r.source.name + "」")
              }
            />
          ))}
        </details>
      )}
      {plan && (
        <div className="dependencyHint" aria-live="polite">
          {date && (
            <p>
              {date.due ? "当前交期 " + date.due : "排期不完整"}
              {"tasks" in task && " · " + own.length + " 个执行项"}
            </p>
          )}
          {row && (
            <>
              <p>
                最晚完成 {row.latest || "超出范围"} · {buffer(row)}
              </p>
              {row.minStart && <p>最早投入 {row.minStart}</p>}
              {row.minFinish && <p>最早可完成 {row.minFinish}</p>}
            </>
          )}
          {autoSchedule && can && (
            <button type="button" className="btn" onClick={autoSchedule}>
              按依赖自动排期
            </button>
          )}
          {!!affected.length && (
            <>
              <b className="red">需核对 {affected.length} 个执行项</b>
              {affected.slice(0, 6).map((r) => (
                <p key={r.task.id}>
                  {r.project.name} / {r.task.name} ·{" "}
                  {r.blocked || r.due + " → " + r.projected}
                </p>
              ))}
              <small>保存前将提示新增风险，确认后才会顺延。</small>
            </>
          )}
        </div>
      )}
    </section>
  );
}
function criticalChain(rows: Map<string, DependencyRisk>) {
  let worst: DependencyRisk | undefined;
  for (const row of rows.values()) {
    if (!row.inScope || row.slack === null || row.status === "已完成") continue;
    if (!worst || row.slack < worst.slack!) worst = row;
  }
  const names: string[] = [];
  while (worst) {
    names.push(worst.task.name);
    worst = rows.get(worst.next);
  }
  return names;
}

export function RiskDialog() {
  const { p, s, m, modal, edit, open, change, jump } = usePlan();
  const related = useRelatedEditor("交付风险", false);
  const [initial, reset] = useState({
    revision: s.revision,
    project: p.id,
    group: s.id,
    day: today(),
  });
  const [root, select] = useState(modal.id ?? "");
  const [delay, setDelay] = useState("0");
  const [avoid, setAvoid] = useState(false);
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const stale =
    initial.revision !== s.revision ||
    initial.project !== p.id ||
    initial.group !== s.id ||
    initial.day !== today();
  const valid =
    !!delay && Number.isInteger(+delay) && +delay >= 0 && +delay <= 365;
  const { rows, changes, graph } = useMemo(
    () =>
      previewCascade(
        s.data,
        p,
        {
          today: initial.day,
          edit,
          editable: s.me.manager ? undefined : s.me.projects,
          root,
          delay: root && valid ? +delay : 0,
          avoid,
        },
        m,
      ),
    [s.data, s.me, p, initial.day, edit, root, delay, valid, avoid, m],
  );
  const list = [...rows.values()].filter((r) => r.inScope);
  const chain = criticalChain(rows);
  const late = list.filter(
    (r) =>
      !r.task.actual && !r.blocked && impactWarnings(s, r).some((x) => x.late),
  );
  const blocked = list.filter((r) => !!r.blocked);
  function exceedsPhase(r: DependencyRisk) {
    const limit = r.deadlines[0];
    const due = r.projected || r.due;
    return !!(limit && due && due > limit.date && !r.task.actual);
  }
  const phaseLate = list.filter(exceedsPhase);
  const candidate = useMemo(() => {
    if (!changes.size) return m;
    const shift = (t: Task) =>
      changes.has(t.id) ? { ...t, start: changes.get(t.id)! } : t;
    const projects = s.data.projects.map((q) => ({
      ...q,
      rootTasks: q.rootTasks?.map(shift),
      features: q.features.map((f) => ({
        ...f,
        tasks: f.tasks.map(shift),
      })),
    }));
    return analyze({ ...s.data, projects });
  }, [s.data, m, changes]);
  const marks = new Map(
    s.data.projects.flatMap((q) =>
      q.marks.map((mark) => [mark.id, mark] as const),
    ),
  );
  const affected = new Set(
    list.flatMap((r) =>
      r.marks
        .filter(
          (mark) =>
            r.blocked || r.due !== r.projected || r.projected > mark.date,
        )
        .map((mark) => mark.id),
    ),
  );
  const allowed =
    edit &&
    !!s.planning &&
    !busy &&
    valid &&
    !stale &&
    !!changes.size &&
    !blocked.length;
  async function save() {
    if (!allowed) return;
    if (initial.day !== today()) {
      fail(true);
      return;
    }
    wait(true);
    const ok = await change(
      "联动顺延 · " + p.name + " · " + changes.size + " 项",
      (data) => {
        for (const project of data.projects)
          for (const f of containers(project))
            for (const t of f.tasks) {
              const start = changes.get(t.id);
              if (start) t.start = start;
            }
      },
    );
    wait(false);
    fail(!ok);
  }
  return (
    <>
      <Dialog
        title="交付风险"
        close={() => {
          if (!busy) open();
        }}
        wide
      >
        <div className="body riskDialog" inert={busy}>
          <div className="riskOptions">
            <label>
              联动范围
              <Select
                value={root}
                onChange={(e) => {
                  select(e.target.value);
                  setDelay("0");
                }}
              >
                <option value="">全项目 · 修正前置冲突</option>
                {[...graph.nodes.values()]
                  .filter((n) => n.project.id === p.id)
                  .map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.path} 及下游
                    </option>
                  ))}
              </Select>
            </label>
            <label>
              顺延（工作日）
              <input
                type="number"
                min="0"
                max="365"
                step="1"
                value={delay}
                disabled={!root}
                onChange={(e) => setDelay(e.target.value)}
              />
            </label>
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={avoid}
              onChange={(e) => setAvoid(e.target.checked)}
            />
            顺延时避开人力冲突（向后查找一年）
          </label>
          {stale && (
            <div className="dependencyHint" role="status">
              计划或日期已更新，顺延方案需重新确认。
              <button
                type="button"
                className="btn"
                onClick={() => {
                  if (root && graph.nodes.get(root)?.project.id !== p.id) {
                    select("");
                    setDelay("0");
                  }
                  fail(false);
                  reset({
                    revision: s.revision,
                    project: p.id,
                    group: s.id,
                    day: today(),
                  });
                }}
              >
                重新计算
              </button>
            </div>
          )}
          {!valid && (
            <ErrorLine text="请输入 0 至 365 之间的整数，单位为工作日。" />
          )}
          {!edit && <p className="hint">当前项目只读，不能保存调整。</p>}
          <div className="riskOverview" aria-live="polite">
            <strong>
              预览顺延 {changes.size} 项 · {blocked.length} 项受阻
            </strong>
            <p>
              全组超载 {m.conflicts.length} → {candidate.conflicts.length} 人次
            </p>
            {blocked.length > 0 ? (
              <p className="red">
                存在受阻项，无法部分提交。请先核对以下原因。
              </p>
            ) : (
              !!changes.size && (
                <p>
                  确认后将更新{" "}
                  {
                    new Set(
                      list
                        .filter((r) => changes.has(r.task.id))
                        .map((r) => r.project.id),
                    ).size
                  }{" "}
                  个项目中相关执行项的开始日期，保留负责人及投入曲线。
                </p>
              )
            )}
            {late.length > 0 && (
              <p className="red">
                预计 {late.length} 项晚于准出或交付基线，详见下方明细。
              </p>
            )}
            {phaseLate.length > 0 && (
              <p className="red">
                预计 {phaseLate.length} 项超出阶段截止，请核对下方的阶段与交期。
              </p>
            )}
            {chain.length > 0 && <p>关键路径　{chain.join(" → ")}</p>}
            {!!affected.size && (
              <p className="red">
                需关注的里程碑　
                {[...affected]
                  .map((id) => marks.get(id)!.name + " " + marks.get(id)!.date)
                  .join("、")}
              </p>
            )}
          </div>
          <details className="riskGuide">
            <summary>缓冲与等待时间的计算规则</summary>
            <p>
              以阶段截止、里程碑和项目结束日中最早的日期为准，根据后续工期和依赖间隔倒推最晚完成日。缓冲是预计交期与最晚完成日之间的工作日差。缓冲为零或负数时标记为关键，剩余
              1–2 个工作日时标记为临近风险。仅展示缓冲最少的一条路径。
            </p>
            <p>
              选择执行项后可模拟顺延。开工日按首次投入日期计算，事件和等待按计划开始日计算。勾选「顺延时避开人力冲突」后，系统将在满足依赖的前提下查找连续可用的时段，保留逐日投入曲线和其他任务的排期。人力等待仅统计避让冲突导致的额外顺延。
            </p>
            <p>
              已锁定或已完成的任务无法整体移动。若任务在今天以前或冻结期内有投入，也无法整体移动。
              {p.freezeUntil && "冻结至 " + p.freezeUntil + "（含）。"}
            </p>
          </details>
          {!list.length && (
            <p className="hint">
              暂无执行项。请先在特性树添加执行项，再关联前置项和里程碑。
            </p>
          )}
          <div>
            {[...list]
              .sort(
                (a, b) =>
                  Number(!!b.blocked) - Number(!!a.blocked) ||
                  Number(exceedsPhase(b)) - Number(exceedsPhase(a)) ||
                  Number(changes.has(b.task.id)) -
                    Number(changes.has(a.task.id)),
              )
              .map((row) => {
                const { task, projected, due, blocked, slack } = row;
                const mark = [...row.marks].sort((a, b) =>
                  a.date.localeCompare(b.date),
                )[0];
                const errors = candidate.errors.get(task.id);
                return (
                  <article key={task.id} className="riskRow">
                    <div className="riskHeading">
                      <span className="riskBadge" data-risk={row.status}>
                        {row.status}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (row.project.id !== p.id) jump(task.id);
                          open(
                            "task",
                            task.id,
                            m.items.get(task.id)?.feature.id,
                          );
                        }}
                      >
                        {row.project.id !== p.id && row.project.name + " / "}
                        {task.name}
                        <ArrowRight size={14} />
                      </button>
                      {task.locked && (
                        <span className="flex">
                          <LockKeyhole size={14} />
                          锁定
                        </span>
                      )}
                      <span className="push">
                        {task.mode && taskMeasure(task) + " · "}
                        {taskOwner(task, m.people.get(task.owner)?.name)}
                      </span>
                    </div>
                    <div className="riskDates">
                      <span>
                        {task.actual ? "实际" : "预计"}{" "}
                        {due || (task.mode === "unknown" ? "待估算" : "待排期")}
                        {changes.has(task.id) && <b> → {projected}</b>}
                      </span>
                      <span>最晚 {row.latest || "超出范围"}</span>
                      <strong
                        className={slack !== null && slack < 0 ? "red" : ""}
                      >
                        {buffer(row)}
                      </strong>
                    </div>
                    {!!row.deadlines.length && (
                      <div className="riskLinks">
                        {exceedsPhase(row) && (
                          <strong className="red">预计超出阶段截止</strong>
                        )}
                        {row.deadlines.map((d) => (
                          <DeadlineLink
                            key={d.target.id}
                            deadline={d}
                            inspect={related.inspect}
                          />
                        ))}
                      </div>
                    )}
                    {!!row.rules.length && (
                      <div className="riskLinks">
                        {row.rules.map((rule) => (
                          <RelationLink
                            key={JSON.stringify([rule.target.id, rule.id])}
                            node={rule.target}
                            inspect={related.inspect}
                            predecessor={rule.id}
                            feature={rule.source}
                            name={"前置 · " + rule.source.path}
                            text={
                              describe(rule) +
                              (rule.target.id === task.id
                                ? ""
                                : " · 继承自上级")
                            }
                          />
                        ))}
                        {row.minStart && " · 最早开工 " + row.minStart}
                        {row.minFinish && " · 最早完成限制 " + row.minFinish}
                        {!!row.violation && (
                          <span className="red">
                            {" "}
                            · 原计划违反约束 {row.violation} 工作日
                          </span>
                        )}
                      </div>
                    )}
                    {(changes.has(task.id) || blocked) && row.cause && (
                      <p>{explainDependency(row)}</p>
                    )}
                    {changes.has(task.id) && (
                      <p>
                        开始 {task.start} → {row.start} · 依赖等待{" "}
                        {row.dependencyDays} 工作日
                        {avoid && " · 人力等待 " + row.resourceDays + " 工作日"}
                      </p>
                    )}
                    {row.wait && <p>{row.wait}</p>}
                    {!blocked &&
                      !task.actual &&
                      impactWarnings(s, row).map(({ text, late }) => (
                        <p key={text} className={late ? "red" : ""}>
                          {text}
                        </p>
                      ))}
                    {mark && (
                      <p className={projected > mark.date ? "red" : ""}>
                        <Diamond size={12} /> {mark.name} · {mark.date}
                        {projected > mark.date && " · 超出里程碑"}
                      </p>
                    )}
                    {errors && (
                      <p className="red">
                        人力冲突 {errors.length} 天 · 首日 {errors[0].day}
                      </p>
                    )}
                    {blocked && (
                      <strong className="red">无法顺延 · {blocked}</strong>
                    )}
                  </article>
                );
              })}
          </div>
          {failed && !stale && (
            <ErrorLine text="保存失败，请核对版本、项目权限与锁定状态。" />
          )}
        </div>
        <footer>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => open()}
          >
            关闭
          </button>
          {edit && (
            <button
              type="button"
              className="primary push"
              disabled={!allowed}
              onClick={save}
            >
              确认顺延 {changes.size} 项
            </button>
          )}
        </footer>
      </Dialog>
      {related.dialog}
    </>
  );
}

function eventLabel(
  type: DependencyType,
  event: { first: string; due: string; release?: string } | undefined,
  source?: Source,
  gate?: Predecessor["gate"],
) {
  const start = type[0] === "S";
  const day = start ? event?.first : gate ? event?.release : event?.due;
  if (source?.phase) return (start ? "阶段开始 " : "阶段结束 ") + day;
  const label = source?.leaves.some((t) => t.mode) ? "开始 " : "首次投入 ";
  return day ? (start ? label : gate ? "准出 " : "交付 ") + day : "排期不完整";
}
function describe(rule: Predecessor) {
  const type = rule.type ?? "FS";
  return (
    (rule.gate ? "开发准出 · " : "") +
    relationLabels[type] +
    "（" +
    type +
    "） · " +
    (rule.lag ? "间隔 " + rule.lag + " 工作日" : "无额外间隔")
  );
}
type Destination = {
  node: Node;
  predecessor: string | null;
  group: string;
  viewer: string;
};
export function useRelatedEditor(returnName: string, dirty: boolean) {
  const { s } = usePlan();
  const { destination, show, back } = useDialogDestination<Destination>();
  const inspect: Inspect = (node, predecessor, button) =>
    show({ node, predecessor, group: s.id, viewer: s.me.id }, button);
  return {
    inspect,
    dialog: destination && (
      <RelatedEditor
        destination={destination}
        back={back}
        returnName={returnName}
        unsaved={dirty}
      />
    ),
  };
}

// Keep the original editor mounted. Resolve the linked node against the
// saved group, never a draft tree with unsaved moves or allocations.
function RelatedEditor({
  destination,
  back,
  returnName,
  unsaved,
}: {
  destination: Destination;
  back: () => void;
  returnName: string;
  unsaved: boolean;
}) {
  const context = usePlan();
  const { s, change } = context;
  const { node, predecessor, group, viewer } = destination;
  const project = s.data.projects.find((q) => q.id === node.project.id);
  const current = useMemo(
    () => (project ? indexTree(project).byId.get(node.id) : undefined),
    [project, node.id],
  );
  const valid =
    !!project &&
    !!current &&
    group === s.id &&
    viewer === s.me.id &&
    current.parentId === node.parentId &&
    !!current.feature === !!node.feature;
  const editable =
    valid &&
    !!s.dependencyTree &&
    (s.me.manager || s.me.projects.includes(node.project.id));
  const form = useDraft<Task | Feature>(
    valid ? (current.task ?? current.feature) : undefined,
    () => node.value,
  );
  const issue = useMemo(
    () => phaseRangeProblem(form.base, form.draft, s.data),
    [form.base, form.draft, s.data],
  );
  const editingPhase =
    predecessor === null ||
    s.data.projects.some((q) => q.phases.some((v) => v.id === predecessor));
  const [busy, setBusy] = useState(false);
  const close = async () => {
    if (
      !busy &&
      (!form.dirty ||
        (await confirmDiscard("仅放弃当前依赖修改，保留原特性草稿。")))
    )
      back();
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !editable || !form.dirty || form.conflicts.length || issue)
      return;
    setBusy(true);
    const ok = await change(
      "调整依赖 · " + current.name,
      (d) => {
        const q = d.projects.find((v) => v.id === project.id)!;
        const n = indexTree(q).byId.get(node.id)!;
        const value = n.task ?? n.feature!;
        value.predecessors = form.draft.predecessors;
        value.milestoneId = form.draft.milestoneId;
        value.phaseDeadline = form.draft.phaseDeadline;
      },
      true,
    );
    if (ok) back();
    else setBusy(false);
  };
  return (
    <Context.Provider
      value={{ ...context, p: project ?? context.p, edit: editable }}
    >
      <Dialog
        title={
          (editable ? "修改" : "查看") + (editingPhase ? "项目阶段" : "依赖")
        }
        close={close}
      >
        <form
          className="relatedEditor"
          data-draft={form.dirty || undefined}
          onSubmit={save}
          inert={busy}
        >
          <div className="body">
            <div className="relatedScope">
              <small>
                {project?.name} / {current?.kind}
              </small>
              <strong>{current?.name || node.name}</strong>
              {valid && (
                <p>
                  {current.feature
                    ? "影响该分支下的 " +
                      current.leaves.length +
                      " 个执行项，新增下级也会继承。"
                    : "仅设置此执行项的约束。"}
                </p>
              )}
              {unsaved && (
                <p>「{returnName || "新特性"}」的草稿已保留，不会一并提交。</p>
              )}
            </div>
            {!valid ? (
              <ErrorLine text="目标节点已移动、删除或身份已变更，请返回后重新查看。" />
            ) : (
              <>
                {!editable && (
                  <p className="hint">此项目只读，请联系项目编辑者调整依赖。</p>
                )}
                {form.conflicts.length > 0 && <DraftReview {...form} />}
                {editingPhase ? (
                  <PhaseFields
                    task={form.draft}
                    update={form.update}
                    can={editable}
                    parent={current.parentId}
                    focus={predecessor}
                  />
                ) : (
                  <DependencyFields
                    task={form.draft}
                    update={form.update}
                    parent={current.parentId}
                    can={editable}
                    focus={predecessor}
                  />
                )}
              </>
            )}
          </div>
          <footer>
            <button type="button" className="btn" onClick={close}>
              返回
            </button>
            {editable && (
              <button
                className="primary push"
                disabled={!form.dirty || !!form.conflicts.length || !!issue}
              >
                保存并返回
              </button>
            )}
          </footer>
        </form>
      </Dialog>
    </Context.Provider>
  );
}
