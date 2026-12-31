import { useLayoutEffect, useMemo, useState, useRef } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  CalendarRange,
  X,
  Minus,
  Plus,
} from "lucide-react";
import { md } from "../domain/calendar";
import { phaseNames } from "../domain/names";
import { dependencyProjectLabels } from "./taskLabels";
import { phaseRanges } from "../domain/overhead";
import {
  phaseBand,
  phaseWindows,
  phaseProblem,
  selectPhase,
  phaseLabels as labels,
} from "../domain/phaseBand";
import type {
  Task,
  Feature,
  Predecessor,
  DependencyType,
} from "../domain/plan";
import { dependencyGraph, type Graph } from "../domain/relations";
import { Select, usePlan } from "./common";
import { DeadlineLink, RelationLink, type Inspect } from "./RelationLink";
import "./PhaseFields.css";

// Resolve all phases before filtering by project or selected conditions.
// The collapsed editor doesn't need to build a task dependency graph.
function usePhaseNames() {
  const { s } = usePlan();
  return useMemo(() => phaseNames(s.data.projects), [s.data.projects]);
}

// A local phase can be named exactly like another project's full path.
function summaryName(
  phases: ReturnType<typeof phaseNames>,
  project: string,
  id: string,
) {
  const phase = phases.get(id);
  return phase?.projectId === project && !phase.repeated
    ? phase.name
    : phase?.path;
}

// Keep the selection visible even when the dependency editor is closed.
export function PhaseSummary({
  task,
  parent,
  edit,
}: {
  task: Feature | Task;
  parent: string;
  edit?: () => void;
}) {
  const { p } = usePlan();
  const phases = usePhaseNames();
  function names(value: Task | Feature) {
    const ids = new Set((value.predecessors ?? []).map((e) => e.id));
    if (value.phaseDeadline) ids.add(value.phaseDeadline.id);
    return [...ids]
      .map((id) => summaryName(phases, p.id, id))
      .filter(Boolean)
      .join(" → ");
  }
  let label = names(task);
  const own = !!label;
  const parents = new Set<string>();
  for (let id = parent; !label && id && !parents.has(id);) {
    parents.add(id);
    const next = p.features.find((f) => f.id === id);
    if (!next) break;
    label = names(next);
    id = next.parentId ?? "";
  }
  if (!label) return null;
  const text = (
    <>
      <CalendarRange size={16} />
      {own ? "项目阶段" : "继承阶段"}
      <b>{label}</b>
    </>
  );
  return edit ? (
    <button type="button" className="phaseSummary" onClick={edit}>
      {text}
      <ChevronRight size={16} />
    </button>
  ) : (
    <span className="phaseSummary">{text}</span>
  );
}

function Offset({
  name,
  value,
  can,
  change,
}: {
  name: string;
  value: number;
  can: boolean;
  change: (v: number) => void;
}) {
  const valid = Number.isInteger(value) && value >= 0 && value <= 365;
  return (
    <div className="phaseOffset">
      <span>{name}</span>
      <div>
        <button
          type="button"
          aria-label={name + "减少一天"}
          disabled={!can || !valid || value <= 0}
          onClick={() => change(value - 1)}
        >
          <Minus size={15} />
        </button>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={365}
          required
          step={1}
          aria-label={name + "工作日"}
          disabled={!can}
          value={Number.isNaN(value) ? "" : value}
          onChange={(e) => change(e.target.valueAsNumber)}
        />
        <button
          type="button"
          aria-label={name + "增加一天"}
          disabled={!can || !valid || value >= 365}
          onClick={() => change(value + 1)}
        >
          <Plus size={15} />
        </button>
      </div>
      <span>个工作日</span>
    </div>
  );
}
export function PhaseFields<T extends Feature | Task>({
  task,
  parent,
  update,
  can,
  inspect,
  focus,
  due,
  graph: preview,
}: {
  task: T;
  parent: string;
  update: (v: T) => void;
  can: boolean;
  inspect?: Inspect;
  focus?: string | null;
  due?: string;
  graph?: Graph;
}) {
  const { s, p } = usePlan();
  const graph = useMemo(
    () => preview ?? dependencyGraph(s.data.projects),
    [preview, s.data.projects],
  );
  const [view, setView] = useState("");
  const [pending, confirm] = useState<{ id: string; draft: T } | null>(null);

  const { sources } = graph;
  const names = usePhaseNames();
  const projectNames = useMemo(
    () => dependencyProjectLabels(s.data.projects),
    [s.data.projects],
  );
  const phaseName = (id: string) => names.get(id)?.name ?? "阶段已移除";
  const conditionName = (id: string) => {
    const label = names.get(id);
    return label?.repeated ? label.path : phaseName(id);
  };
  const { edges, selected, custom } = phaseBand(task, sources);
  const end = task.phaseDeadline;
  const last = end && sources.get(end.id);
  const first = sources.get(selected[0]);
  const origin = first ?? last ?? sources.get(edges[0]?.id);
  const projects = [
    p,
    ...s.data.projects.filter((q) => q.id !== p.id && q.phases.length),
  ];
  const project = projects.find((q) => q.id === view) ?? origin?.project ?? p;
  const band = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = band.current;
    if (!row) return;
    // A native dialog may still have zero layout when React mounts its fields.
    // Adjust only this strip once sized, leaving the editor's scroll position intact.
    const reveal = () => {
      const active = row.querySelectorAll<HTMLButtonElement>(
        "button[aria-pressed=true]",
      );
      if (!row.clientHeight || !active.length) return;
      const top = active[0].offsetTop;
      const last = active[active.length - 1];
      const bottom = last.offsetTop + last.offsetHeight;
      if (top < row.scrollTop || bottom > row.scrollTop + row.clientHeight)
        row.scrollTop = Math.max(0, (top + bottom - row.clientHeight) / 2);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    return () => observer.disconnect();
  }, [project.id, project.phases, first?.id, last?.id]);
  const ranges = phaseRanges(project);
  const inherited = graph.rules(parent).filter((e) => e.source.phase);
  const deadlines = graph.deadlines(parent, s.data.calendar);
  const bounds = phaseWindows(graph, s.data.calendar)(task, parent);
  const { start, direct, earliest, cutoff, invalid } = bounds;
  const conflict = !!phaseProblem(bounds);
  const [expanded, expand] = useState(
    focus !== undefined || invalid || conflict,
  );
  if (!s.phaseDependencies || !s.planning) return null;
  const advanced = expanded || invalid;
  const options =
    custom &&
    advanced &&
    projects.map(
      (q) =>
        q.phases.length > 0 && (
          <optgroup key={q.id} label={projectNames.get(q.id)}>
            {phaseRanges(q).map((v) => (
              <option key={v.id} value={v.id}>
                {phaseName(v.id)} · {v.to}
                {q.id !== p.id && " · " + projectNames.get(q.id)}
              </option>
            ))}
          </optgroup>
        ),
    );
  const choose = (id: string, replace = false) => {
    if (!can) return;
    if (custom && !replace) return confirm({ id, draft: task });
    confirm(null);
    const next = selectPhase(task, sources, id, replace);
    if (!next.phaseDeadline || custom) expand(false);
    update(next);
  };
  const modify = (id: string, patch?: Partial<Predecessor>) => {
    const list = (task.predecessors ?? []).flatMap((e) =>
      e.id !== id ? [e] : patch ? [{ ...e, ...patch }] : [],
    );
    update({ ...task, predecessors: list.length ? list : undefined });
  };
  const hasRule = !!end || !!edges.length;
  const pendingSource =
    pending && pending.draft === task
      ? pending.id
        ? sources.get(pending.id)
        : null
      : undefined;
  const dateLabel = (v: (typeof ranges)[number]) =>
    phaseName(v.id) + " · " + v.from + " 至 " + v.to;
  const selectedNames = selected.map(phaseName);
  return (
    <section className="phaseFields" aria-label="项目阶段">
      <div className="bandHead">
        <strong>
          <CalendarRange size={16} />
          项目阶段
        </strong>
        {projects.length > 1 && (
          <Select
            aria-label="阶段所属项目"
            value={project.id}
            onChange={(e) => {
              setView(e.target.value);
              confirm(null);
            }}
          >
            {projects.map((q) => (
              <option key={q.id} value={q.id}>
                {q.id === p.id ? "当前项目" : projectNames.get(q.id)}
              </option>
            ))}
          </Select>
        )}
      </div>
      {s.phaseDeadlines && !!ranges.length && (
        <div
          key={project.id}
          ref={band}
          className="phaseBand"
          role="group"
          aria-label="选择一个或两个相邻阶段"
        >
          {ranges.map((v) => {
            const pressed = selected.includes(v.id);
            return (
              <button
                type="button"
                key={v.id}
                className={"c" + v.color}
                data-band-phase={v.id}
                disabled={!can}
                aria-pressed={pressed}
                aria-label={dateLabel(v)}
                title={dateLabel(v)}
                onClick={() => choose(v.id)}
              >
                <span>{phaseName(v.id)}</span>
                <small>
                  {md(v.from)}
                  {v.from !== v.to && <> – {md(v.to)}</>}
                </small>
                {pressed && <Check size={12} aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
      {!ranges.length && <p>当前项目暂无阶段，可在时间轴添加。</p>}
      {!hasRule && !!ranges.length && (
        <p>
          {can ? "可选一个阶段，或连续选择两个相邻阶段。" : "本级未设置阶段"}
        </p>
      )}
      {hasRule && (
        <div className="bandChoice">
          <span>{custom ? "已有条件" : "已选"}</span>
          <strong>
            {!custom &&
              origin &&
              origin.project.id !== project.id &&
              projectNames.get(origin.project.id) + " / "}
            {custom
              ? [
                  ...new Set([
                    ...edges.map((e) => e.id),
                    ...(end ? [end.id] : []),
                  ]),
                ]
                  .map(
                    (id) => summaryName(names, project.id, id) ?? "阶段已移除",
                  )
                  .join("、")
              : selectedNames.join(" → ")}
          </strong>
          {can && (
            <button
              type="button"
              aria-label="清除本级阶段"
              onClick={() => choose("")}
            >
              清除
            </button>
          )}
        </div>
      )}
      {first && end && (
        <div className="bandStatus" role="status">
          <div>
            <span>最早开工</span>
            <b>{earliest || "待确认"}</b>
          </div>
          <div>
            <span>最晚交付</span>
            <b>{cutoff || "待确认"}</b>
          </div>
          <button
            type="button"
            className="bandMore"
            aria-expanded={advanced}
            onClick={() => expand(!advanced)}
          >
            更多设置
            <ChevronDown size={14} />
          </button>
        </div>
      )}
      {first && end && advanced && (
        <div className="bandAdvanced">
          <Offset
            name="首段开始后"
            value={edges[0].lag}
            change={(lag) => modify(first.id, { lag })}
            can={can}
          />
          <Offset
            name="末段结束前"
            value={end.advance}
            change={(advance) =>
              update({ ...task, phaseDeadline: { ...end, advance } })
            }
            can={can}
          />
        </div>
      )}
      {custom && (
        <>
          {edges.map((e) => (
            <p key={e.id}>
              {conditionName(e.id)} · {labels[e.type ?? "FS"]}
              {e.lag ? " · 间隔 " + e.lag + " 工作日" : ""}
            </p>
          ))}
          {end && <p>最晚交付 {direct || "待确认"}</p>}
          <button
            type="button"
            className="bandMore"
            aria-expanded={advanced}
            onClick={() => expand(!advanced)}
          >
            查看原有条件
            <ChevronDown size={14} />
          </button>
        </>
      )}
      {invalid ? (
        <p className="red">请填写 0–365 之间的整数工作日，并核对阶段日期。</p>
      ) : conflict ? (
        <p role="alert" className="red">
          {earliest > cutoff ? "最早开工" : "最早完成"}
          晚于最晚交付，请减少间隔或扩展阶段范围。
        </p>
      ) : (
        cutoff &&
        due &&
        due > cutoff && (
          <p className="red">
            当前交期 {due} 超过阶段截止 {cutoff}，自动排期不会采用超期方案。
          </p>
        )
      )}
      {first &&
        ((start && earliest > start) || (cutoff && cutoff < direct)) && (
          <p>以上日期已计入上级阶段限制。</p>
        )}
      {pendingSource !== undefined && can && (
        <div className="bandReplace" role="group" aria-label="确认替换阶段条件">
          <p>
            {pendingSource
              ? "改为「" +
                conditionName(pendingSource.id) +
                "」将替换本级自定义阶段条件，保留提前工作日。"
              : "清除本级所有阶段条件？"}
            特性依赖和上级要求不变。
          </p>
          <button type="button" className="btn" onClick={() => confirm(null)}>
            取消操作
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => choose(pendingSource?.id ?? "", true)}
          >
            {pendingSource ? "替换条件" : "确认清除"}
          </button>
        </div>
      )}
      {custom && advanced && (
        <div className="bandLegacy">
          {s.phaseDeadlines && (
            <div
              className={
                "deadlineFields" + (focus === null ? " relFocused" : "")
              }
            >
              <label>
                阶段截止
                <Select
                  disabled={!can}
                  aria-label="阶段截止"
                  value={end?.id ?? ""}
                  onChange={(e) =>
                    update({
                      ...task,
                      phaseDeadline: e.target.value
                        ? { id: e.target.value, advance: end?.advance ?? 0 }
                        : undefined,
                    })
                  }
                >
                  <option value="">
                    {deadlines.length ? "沿用上级截止日期" : "未设置"}
                  </option>
                  {options}
                </Select>
              </label>
              {end && (
                <label className="deadlineAdvance">
                  提前
                  <input
                    disabled={!can}
                    type="number"
                    aria-label="提前工作日"
                    required
                    step={1}
                    min={0}
                    max={365}
                    value={Number.isNaN(end.advance) ? "" : end.advance}
                    onChange={(e) =>
                      update({
                        ...task,
                        phaseDeadline: {
                          ...end,
                          advance: e.target.valueAsNumber,
                        },
                      })
                    }
                  />
                  工作日
                </label>
              )}
              <small>
                0 表示可在阶段末日交付。只设截止时，请移除下方的开工条件。
              </small>
            </div>
          )}
          {edges.map(({ id, type = "FS", lag }) => {
            const source = sources.get(id);
            if (!source?.phase) return null;
            const { phase } = source;
            const name = conditionName(id);
            return (
              <div
                className={"relEdge" + (focus === id ? " relFocused" : "")}
                key={id}
              >
                <div className="relHead">
                  <span>
                    <b>{names.get(id)?.path}</b>
                    <small>
                      阶段开始 {phase.from} · 阶段结束 {phase.to}
                    </small>
                  </span>
                  {can && (
                    <button
                      type="button"
                      className="icon tiny"
                      aria-label={"移除阶段条件" + name}
                      onClick={() => modify(id)}
                    >
                      <X />
                    </button>
                  )}
                </div>
                <div className="relParams">
                  <Select
                    aria-label={name + "阶段条件"}
                    value={type}
                    disabled={!can}
                    onChange={(e) =>
                      modify(id, { type: e.target.value as DependencyType })
                    }
                  >
                    {Object.entries(labels).map(([k, v]) => (
                      <option key={k} value={k}>
                        {k} · {v}
                      </option>
                    ))}
                  </Select>
                  <input
                    type="number"
                    aria-label={name + "间隔工作日"}
                    min={0}
                    max={365}
                    required
                    step={1}
                    disabled={!can}
                    value={Number.isNaN(lag) ? "" : lag}
                    onChange={(e) =>
                      modify(id, { lag: e.target.valueAsNumber })
                    }
                  />
                  工作日
                </div>
                <small>
                  从阶段{type[0] === "S" ? "开始" : "结束"}
                  {type === "FS" ? "的下一工作日" : "当日"}起
                  {lag ? "再间隔 " + lag + " 个工作日" : ""}，本项才可
                  {type[1] === "S" ? "开工" : "完成"}。
                </small>
              </div>
            );
          })}
        </div>
      )}
      {!!inherited.length && (
        <div className="relInherited">
          <b>继承的阶段条件</b>
          {inherited.map((e) => (
            <RelationLink
              key={JSON.stringify([e.id, e.target.id])}
              inspect={inspect}
              node={e.target}
              predecessor={e.id}
              name={e.source.project.name + " / 项目阶段 / " + phaseName(e.id)}
              text={
                labels[e.type] + (e.lag ? " · 间隔 " + e.lag + " 工作日" : "")
              }
            />
          ))}
        </div>
      )}
      {!!deadlines.length && (
        <div className="relInherited">
          <b>继承的阶段截止 · 最晚交付 {deadlines[0].date}</b>
          {deadlines.map((d) => (
            <DeadlineLink key={d.target.id} deadline={d} inspect={inspect} />
          ))}
        </div>
      )}
    </section>
  );
}
