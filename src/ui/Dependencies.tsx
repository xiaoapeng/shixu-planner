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

import { draftProjects, relationLabels, type Node } from "../domain/relations";
import type { Feature, DependencyType, Predecessor } from "../domain/plan";
import { indexTree } from "../domain/tree";
import { useDraft, DraftReview } from "./DraftReview";
import {
  ListTree,
  ChevronRight,
  ChevronDown,
  ArrowUpRight,
} from "lucide-react";
export function DependencyFields<T extends Feature | Task>({
  task,
  update,
  can,
  parent,
  inspect,
  focus,
  active = true,
}: {
  active?: boolean;
  inspect?: Inspect;
  focus?: string;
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
  const edges = task.predecessors ?? [];
  const now = today();
  const forecast = useMemo(() => {
    if (!active) return null;
    try {
      const projects = draftProjects(s.data.projects, p, task, parent);
      return previewCascade(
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
  const selected = new Set(edges.map((e) => e.id));
  const choices = [...(graph?.nodes.values() ?? [])].filter(
    (n) => n.id !== task.id,
  );
  const inherited = lookup.graph
    .rules(task.id)
    .filter((e) => e.target.id !== task.id);
  const downstream = lookup.graph
    .lineage(task.id)
    .flatMap((n) => lookup.graph.outgoing.get(n.id) ?? []);
  const children = new Set(node?.leaves.map((t) => t.id));
  const rows = [...(plan?.rows.values() ?? [])].filter((r) => r.inScope);
  const affected = rows.filter((r) => r.blocked || r.due !== r.projected);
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
  const reason = (n: Node) =>
    graph?.relatives(task.id, n.id)
      ? "上下级不可互选"
      : reachable?.has(n.id)
        ? "会形成循环"
        : !s.dependencyTree && (n.feature || n.project.id !== p.id)
          ? "需升级服务"
          : "";
  const setEdges = (v: Predecessor[]) =>
    update({ ...task, predecessors: v.length ? v : undefined });
  function choose(id: string) {
    if (selected.has(id)) setEdges(edges.filter((e) => e.id !== id));
    else if (id && graph?.nodes.has(id) && !reason(graph.nodes.get(id)!))
      setEdges([...edges, { id, lag: 0 }]);
  }
  function patch(i: number, delta: Partial<Predecessor>) {
    setEdges(edges.map((e, j) => (i === j ? { ...e, ...delta } : e)));
  }
  const cards = edges.map(({ id, lag, type = "FS", gate }, i) => {
    const source = lookup.graph.nodes.get(id),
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
              patch(i, {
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
            onChange={(e) => patch(i, { lag: e.target.valueAsNumber })}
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
                  patch(i, {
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
            ? "前项开始"
            : gate
              ? "前项开发准出"
              : "前项全部完成"}
          {type === "FS" ? "的下一工作日" : "当日"}起
          {lag ? "再过 " + lag + " 个工作日" : ""}，本项才可
          {type[1] === "S" ? "开工" : "完成"}。
        </small>
      </div>
    );
  });
  return (
    <section className="dependencyFields">
      {cards.find((_, i) => edges[i].id === focus)}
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
        <small>调整投入、日期或负责人前，请先单独保存解锁。</small>
      )}
      {p.freezeUntil && <small>项目已冻结至 {p.freezeUntil}（含）</small>}
      {inspect && "tasks" in task && (
        <small>本级约束适用于全部下级执行项。新增或移入的工作也会继承。</small>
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
          {choices
            .filter((n) => !selected.has(n.id))
            .map((n) => (
              <option key={n.id} value={n.id} disabled={!!reason(n)}>
                {n.path} · {reason(n) || n.kind}
              </option>
            ))}
        </Select>
      )}
      {can && picker && (
        <div className="relPicker">
          <input
            type="search"
            placeholder="搜索名称、路径或编号"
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
            {!matches.length && <small>没有匹配的特性</small>}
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
                              : plan?.dates.get(n.id)?.due || "计划未排齐")}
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
              {date.due ? "当前交付 " + date.due : "计划未排齐"}
              {"tasks" in task && " · " + own.length + " 个执行项"}
            </p>
          )}
          {row && (
            <>
              <p>
                最晚完成 {row.latest || "超出范围"} · {buffer(row)}
              </p>
              {row.minStart && <p>最早投入 {row.minStart}</p>}
              {row.minFinish && <p>最早完成限制 {row.minFinish}</p>}
            </>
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
              <small>保存前会核对新增风险，是否顺延由你决定。</small>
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
                重新预演
              </button>
            </div>
          )}
          {!valid && <ErrorLine text="顺延天数应为 0–365 个工作日的整数。" />}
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
                有工作受阻，不能只提交一部分。请先查看下方受阻原因。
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
                  个项目的开始日期，保留负责人及投入曲线。
                </p>
              )
            )}
            {late.length > 0 && (
              <p className="red">
                预计 {late.length} 项晚于准出或交付基线，详见下方明细。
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
            <summary>如何计算缓冲和等待？</summary>
            <p>
              由里程碑和项目结束日中较早的日期，按下游工期及前置间隔倒排最晚完成日。缓冲为候选交期到最晚完成日的工作日数。零或负数为关键，剩余
              1–2 天为临近风险。展示缓冲最少的一条路径。
            </p>
            <p>
              选择一项可模拟它延后若干工作日。开工按首次投入计算，事件和等待按计划开始日计算。勾选避让会在依赖满足后，为本次顺延的工作寻找连续可用的排期，保留逐日曲线和其余任务。人力等待只统计额外顺延。
            </p>
            <p>
              已锁定、已完成、含今天以前或冻结期内投入的任务无法整体移动。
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
  source?: Node,
  gate?: Predecessor["gate"],
) {
  const start = type[0] === "S";
  const day = start ? event?.first : gate ? event?.release : event?.due;
  const label = source?.leaves.some((t) => t.mode) ? "开始 " : "首次投入 ";
  return day ? (start ? label : gate ? "准出 " : "交付 ") + day : "计划未排齐";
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
type Inspect = (
  node: Node,
  predecessor: string,
  button: HTMLButtonElement,
) => void;
function RelationLink({
  feature,
  node,
  predecessor,
  name,
  text,
  when,
  inspect,
}: {
  feature?: Node;
  node: Node;
  predecessor: string;
  name: string;
  text: string;
  when?: string;
  inspect?: Inspect;
}) {
  const { s } = usePlan();
  const editable = s.me.manager || s.me.projects.includes(node.project.id);
  const action = "在「" + node.name + "」" + (editable ? "修改" : "查看");
  const info = (
    <>
      {feature ? (
        <FeatureLink node={feature}>{name}</FeatureLink>
      ) : (
        <b>{name}</b>
      )}
      <small>
        {text}
        {when && <span className="relWhen">{when}</span>}
      </small>
    </>
  );
  return (
    <div className="relLink">
      {info}
      {inspect ? (
        <button
          type="button"
          className="editRule"
          onClick={(e) => inspect(node, predecessor, e.currentTarget)}
          aria-label={
            action + " · " + name + " · " + text + (when ? " · " + when : "")
          }
          aria-haspopup="dialog"
        >
          {action}
          <ArrowUpRight size={15} />
          {!editable && "只读"}
        </button>
      ) : (
        <small>设置于「{node.name}」</small>
      )}
    </div>
  );
}
type Destination = {
  node: Node;
  predecessor: string;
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
  const [busy, setBusy] = useState(false);
  const close = async () => {
    if (
      !busy &&
      (!form.dirty ||
        (await confirmDiscard("仅放弃此处的依赖修改，原特性草稿会保留。")))
    )
      back();
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !editable || !form.dirty || form.conflicts.length) return;
    setBusy(true);
    const ok = await change(
      "调整依赖 · " + current.name,
      (d) => {
        const q = d.projects.find((v) => v.id === project.id)!;
        const n = indexTree(q).byId.get(node.id)!;
        const value = n.task ?? n.feature!;
        value.predecessors = form.draft.predecessors;
        value.milestoneId = form.draft.milestoneId;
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
      <Dialog title={editable ? "修改依赖" : "查看依赖"} close={close}>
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
                <DependencyFields
                  task={form.draft}
                  update={form.update}
                  parent={current.parentId}
                  can={editable}
                  focus={predecessor}
                />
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
                disabled={!form.dirty || !!form.conflicts.length}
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
