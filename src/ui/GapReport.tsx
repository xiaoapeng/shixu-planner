import { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Copy } from "lucide-react";
import {
  gapReport,
  isGap,
  isUnassigned,
  type GapLine,
  type GapStats,
  type GapPhase,
  type GapProject,
} from "../domain/gapReport";
import type { TreeNode } from "../domain/tree";
import { GapOverview } from "./GapOverview";
import { GapCards } from "./GapCards";
import { fmt, type Project } from "../domain/plan";
import { Select, monthValue, usePlan } from "./common";
import { GapTrend, useGapTrend } from "./GapTrend";
import "./GapReport.css";

const filters = {
  all: "全部风险",
  gap: "人力缺口",
  conflict: "已分配超载",
  unassigned: "已排期未指派",
  shortage: "同岗余量不足",
  unknownRole: "岗位待确认",
  undated: "未排期",
  noCommitment: "已排期但未确认交期",
  unknown: "待估算",
};
type Filter = keyof typeof filters;
type Row = { project: Project; phase: GapPhase };
const days = (n: number) => fmt(n) + " 人日";
const effort = (n: number) => days(n) + "（" + monthValue(n) + " 人月）";
const range = (phase: GapPhase) =>
  phase.from ? phase.from + " 至 " + phase.to : "待排期";
const label = ({ project, phase }: Row) => project.name + " / " + phase.name;

function warnings(t: GapStats) {
  return [
    t.shortage && "同岗余量不足 " + days(t.shortage),
    t.unknownRole && "岗位待确认 " + days(t.unknownRole),
    t.undated && "未排期 " + days(t.undated),
    t.noCommitment && "已排期但未确认交期 " + t.noCommitment + " 项",
    t.unknown && "待估算 " + t.unknown + " 项",
  ]
    .filter(Boolean)
    .join(" · ");
}
function priorities(rows: Row[], kind: "conflict" | "unassigned") {
  const groups = new Map<
    string,
    { name: string; amount: number; first: string }
  >();
  for (const { phase } of rows)
    for (const l of phase.lines) {
      if (kind === "conflict" ? l.kind !== "conflict" : !isUnassigned(l.kind))
        continue;
      const person = kind === "conflict";
      const id = person ? l.item.task.owner : l.role.trim().toLowerCase();
      const group = groups.get(id) ?? {
        name: person ? l.person : l.role || "岗位待确认",
        amount: 0,
        first: l.day,
      };
      group.amount += Math.round(l.days * 100);
      if (l.day < group.first) group.first = l.day;
      groups.set(id, group);
    }
  if (!groups.size) return "";
  return (
    (kind === "conflict" ? "优先协调人员" : "待指派岗位") +
    "（按缺口排序，最多列出 3 项） · " +
    [...groups.values()]
      .sort((a, b) => b.amount - a.amount || a.first.localeCompare(b.first))
      .slice(0, 3)
      .map(
        (g) => g.name + " " + days(g.amount / 100) + "（最早 " + g.first + "）",
      )
      .join("、")
  );
}
function summary(
  scope: string,
  total: GapStats,
  rows: Row[],
  projects: GapProject[],
  trend: string,
) {
  const top = rows.filter((r) => r.phase.total.gap > 0);
  const examples = rows
    .flatMap(({ project, phase }) =>
      phase.lines
        .filter((l) => l.kind === "noCommitment")
        .map((line) => ({ project, line })),
    )
    .sort((a, b) => a.line.day.localeCompare(b.line.day))
    .slice(0, 3);
  return [
    scope + " · 人力缺口（全周期）",
    "人力缺口 " +
      effort(total.gap) +
      " = 已分配超载 " +
      days(total.conflict) +
      "＋已排期未指派 " +
      days(total.unassigned) +
      "。",
    trend,
    projects.length
      ? "项目分布 · " +
        projects
          .map(({ project, total }) => project.name + " " + days(total.gap))
          .join("、")
      : "",
    top.length ? "优先协调的阶段" : "",
    ...top.slice(0, 5).map((r, i) => {
      const t = r.phase.total;
      return (
        i +
        1 +
        ". " +
        label(r) +
        "（" +
        range(r.phase) +
        "）缺口 " +
        days(t.gap) +
        "，超载 " +
        days(t.conflict) +
        "，未指派 " +
        days(t.unassigned)
      );
    }),
    top.length > 5 ? "另有 " + (top.length - 5) + " 个阶段存在缺口。" : "",
    priorities(rows, "conflict"),
    priorities(rows, "unassigned"),
    warnings(total),
    examples.length
      ? "待确认交期举例 · " +
        examples
          .map(
            ({ project, line }) =>
              project.name +
              " / " +
              line.item.task.name +
              "（" +
              (line.item.end ? "预计 " + line.day : "交期待定") +
              "）",
          )
          .join("、")
      : "",
    total.noCommitment
      ? "请核对相关特性的基线交期、关联里程碑和阶段截止。若无法推算预计交期，请检查排期。"
      : "",
    "未指派投入全额计入缺口。同岗余量不足和岗位待确认均为未指派投入的组成部分，缺口不等同于需要新增的人力。",
  ]
    .filter(Boolean)
    .join("\n");
}

function matches(kind: GapLine["kind"], filter: Filter) {
  if (filter === "all") return true;
  if (filter === "gap") return isGap(kind);
  if (filter === "unassigned") return isUnassigned(kind);
  return kind === filter;
}
function Details({ phase, filter }: { phase: GapPhase; filter: Filter }) {
  const lines = useMemo(
    () => phase.lines.filter((l) => matches(l.kind, filter)),
    [phase, filter],
  );
  return (
    <div className="gapDetails">
      <strong>
        风险明细 · {new Set(lines.map((l) => l.item.task.id)).size} 项
      </strong>
      <GapCards lines={lines} shortageOnly={filter === "shortage"} />
    </div>
  );
}

function StageRow({
  row,
  filter,
  max,
}: {
  row: Row;
  filter: Filter;
  max: number;
}) {
  const [open, toggle] = useState(false);
  const { phase } = row;
  const t = phase.total;
  const full = filter === "all" || filter === "gap";
  const count = filter === "noCommitment" || filter === "unknown";
  const amount = full ? t.gap : t[filter];
  const hint = filter === "all" ? warnings(t) : full ? "" : filters[filter];
  return (
    <div className="gapStageRow">
      <button
        type="button"
        className="gapStageButton"
        aria-expanded={open}
        aria-label={(open ? "收起明细" : "查看明细") + " · " + label(row)}
        onClick={() => toggle(!open)}
      >
        <span>
          <strong>{label(row)}</strong>
          <small>{range(phase)}</small>
        </span>
        <span className="gapBreakdown">
          {full && t.gap > 0 && (
            <>
              <span className="gapTrack" aria-hidden="true">
                <i style={{ width: (100 * t.conflict) / max + "%" }} />
                <i style={{ width: (100 * t.unassigned) / max + "%" }} />
              </span>
              <small>
                超载 {days(t.conflict)} · 未指派 {days(t.unassigned)}
              </small>
            </>
          )}
          {hint && <small>{hint}</small>}
        </span>
        <span className="gapRowAmount">
          <b>{count ? amount + " 项" : amount > 0 ? days(amount) : "待核对"}</b>
          {open ? <ChevronUp /> : <ChevronDown />}
        </span>
      </button>
      {open && <Details phase={phase} filter={filter} />}
    </div>
  );
}

export function GapReport({
  projectId,
  branch,
  branchPath,
}: {
  projectId?: string;
  branch?: TreeNode;
  branchPath?: string;
}) {
  const { s, m } = usePlan();
  const leafIds = useMemo(
    () => branch && new Set(branch.leaves.map((t) => t.id)),
    [branch],
  );
  const report = useMemo(
    () => gapReport({ data: s.data, baselines: s.baselines }, m, leafIds),
    [s.data, s.baselines, m, leafIds],
  );
  const [choice, select] = useState("");
  const [filter, change] = useState<Filter>("all");
  const [limit, more] = useState(6);
  const [copied, mark] = useState("");
  const [manual, show] = useState("");
  const head = useRef<HTMLHeadingElement>(null);
  const riskList = useRef<HTMLDivElement>(null);
  function focusRisk(next: Filter, force = false) {
    change(!force && filter === next ? "all" : next);
    more(6);
    riskList.current?.focus({ preventScroll: true });
    riskList.current?.scrollIntoView({ block: "start" });
  }
  const [expanded, expand] = useState(false);
  const projects = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { project } of report.projects)
      counts.set(project.name, (counts.get(project.name) ?? 0) + 1);
    return report.projects
      .map((p) =>
        counts.get(p.project.name)! > 1
          ? {
              ...p,
              project: {
                ...p.project,
                name: p.project.name + "（" + p.project.id + "）",
              },
            }
          : p,
      )
      .sort((a, b) => b.total.gap - a.total.gap);
  }, [report.projects]);
  const current = projects.find((p) => p.project.id === (projectId ?? choice));
  const all = !projectId && !current;
  const focusProject = (id: string) => {
    select(id);
    more(6);
    head.current?.focus({ preventScroll: true });
    head.current?.scrollIntoView({ block: "start" });
  };
  const total = current?.total ?? report.total;
  const scope =
    (current?.project.name ?? s.name) + (branchPath ? " / " + branchPath : "");
  const scopedProjects = useMemo(
    () => (all ? projects : current ? [current] : []),
    [all, current, projects],
  );
  const trend = useGapTrend(
    scopedProjects,
    current ? JSON.stringify([current.project.id, branch?.id]) : undefined,
    leafIds,
  );
  const rows = useMemo(
    () =>
      scopedProjects
        .flatMap(({ project, phases }) =>
          phases
            .filter((p) => p.lines.length)
            .map((phase) => ({ project, phase })),
        )
        .sort(
          (a, b) =>
            b.phase.total.gap - a.phase.total.gap ||
            b.phase.total.noCommitment - a.phase.total.noCommitment ||
            a.phase.from.localeCompare(b.phase.from),
        ),
    [scopedProjects],
  );
  const top = rows[0];
  const filtered =
    filter === "all"
      ? rows
      : rows
          .filter((r) => r.phase.total[filter] > 0)
          .sort((a, b) => b.phase.total[filter] - a.phase.total[filter]);
  const reportText = useMemo(
    () => summary(scope, total, rows, all ? projects : [], trend.summary),
    [scope, total, rows, all, projects, trend.summary],
  );
  async function copy() {
    try {
      await navigator.clipboard.writeText(reportText);
      mark(reportText);
      show("");
    } catch {
      show(reportText);
      mark("");
    }
  }
  if (!report.projects.length || (!all && !current))
    return (
      <section className="panel gapReport">
        <h2>人力缺口</h2>
        <p>暂无可分析的项目。</p>
      </section>
    );
  return (
    <section className="panel gapReport" aria-label="人力缺口">
      <div className="gapHead">
        <h2 ref={head} tabIndex={-1}>
          人力缺口
        </h2>
        <span>
          {scope} · 全周期缺口 {effort(total.gap)}
        </span>
        {!projectId && (
          <Select
            aria-label="筛选项目"
            value={current?.project.id ?? ""}
            onChange={(e) => {
              select(e.target.value);
              more(6);
            }}
          >
            <option value="">全组项目</option>
            {projects.map(({ project }) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Select>
        )}
        {!all && !projectId && (
          <button
            type="button"
            className="plain blue"
            onClick={() => focusProject("")}
          >
            返回全组
          </button>
        )}
        <button type="button" className="btn" onClick={copy}>
          <Copy size={16} />
          复制汇报摘要
        </button>
        {copied === reportText && <small role="status">已复制</small>}
      </div>
      {manual === reportText && (
        <label className="gapManual">
          请选中并复制汇报摘要
          <textarea
            readOnly
            value={reportText}
            onFocus={(e) => e.target.select()}
          />
        </label>
      )}
      <GapTrend
        trend={trend}
        projects={scopedProjects}
        showUndated={() => focusRisk("undated", true)}
      />
      <GapOverview
        key={JSON.stringify([current?.project.id, branch?.id])}
        total={total}
        projects={scopedProjects}
      />
      {top && top.phase.total.gap > 0 && (
        <p className="gapPeak">
          <strong>{label(top)}</strong> 的缺口最大，为{" "}
          {effort(top.phase.total.gap)}。
        </p>
      )}
      <div className="gapAudit">
        {(
          [
            "shortage",
            "unknownRole",
            "undated",
            "unknown",
            "noCommitment",
          ] as const
        ).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={filter === k}
            onClick={() => focusRisk(k)}
          >
            {filters[k]}{" "}
            <b>
              {k === "unknown" || k === "noCommitment"
                ? total[k] + " 项"
                : days(total[k])}
            </b>
          </button>
        ))}
      </div>
      <details className="gapMethod">
        <summary>缺口与交期风险的统计规则</summary>
        <p>
          人力缺口 = 已排期未指派投入 +
          已分配超载。即使同岗位有余量或岗位尚未确定，未指派投入也全额计入。未排期、待估算、已完成和已释放的投入不计入缺口。1
          人月按 21.75 人日换算。
        </p>
        <p>
          超载按成员逐日核对，只分摊至未完成事项。同岗位余量不足按工作组逐日计算，再按投入比例分摊到各项目和事项。它已包含在未指派投入中。调配前请核对进度、技能和依赖关系。
        </p>
        <p>
          未完成的特性已排期，但所选基线未记录交期，且特性及其上级均未关联里程碑或设置阶段截止时，计入「已排期但未确认交期」，按预计交期归入阶段。无法推算交期时，按开始日期归入阶段。
        </p>
      </details>
      {all && (
        <div className="gapDistribution">
          <strong>项目分布 · {projects.length}</strong>
          <div>
            {projects
              .slice(0, expanded ? projects.length : 4)
              .map(({ project, total }) => (
                <button
                  key={project.id}
                  type="button"
                  onClick={() => focusProject(project.id)}
                >
                  <span>{project.name}</span>
                  <b>{days(total.gap)}</b>
                </button>
              ))}
          </div>
          {projects.length > 4 && (
            <button
              type="button"
              className="plain blue"
              aria-expanded={expanded}
              onClick={() => expand(!expanded)}
            >
              {expanded ? "收起项目" : "展开全部项目"}
            </button>
          )}
        </div>
      )}
      <div className="gapFilters" ref={riskList} tabIndex={-1}>
        <strong>阶段风险 · {filtered.length}</strong>
        <Select
          aria-label="筛选风险"
          value={filter}
          onChange={(e) => {
            change(e.target.value as Filter);
            more(6);
          }}
        >
          {Object.entries(filters).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
      </div>
      {filtered.length > 0 ? (
        <small>
          按{filter === "all" ? "人力缺口" : filters[filter]}
          从高到低排列，展开阶段可查看明细。风险筛选仅影响阶段列表，汇报摘要包含当前范围内的全部风险。
        </small>
      ) : (
        <p className="gapClear">
          {rows.length
            ? "没有符合筛选条件的阶段。"
            : "未发现人力缺口或待核对事项。"}
        </p>
      )}
      {filtered.slice(0, limit).map((row) => (
        <StageRow
          key={JSON.stringify([row.project.id, row.phase.id, filter])}
          row={row}
          filter={filter}
          max={top?.phase.total.gap || 1}
        />
      ))}
      {filtered.length > limit && (
        <button type="button" className="btn" onClick={() => more(limit + 6)}>
          查看更多阶段（剩余 {filtered.length - limit} 个）
        </button>
      )}
    </section>
  );
}
