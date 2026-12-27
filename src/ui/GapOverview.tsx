import { duplicateNames, displayName } from "../domain/names";
import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { gapRoles, roleAvailability } from "../domain/gapCards";
import {
  isUnassigned,
  type GapLine,
  type GapStats,
  type GapProject,
} from "../domain/gapReport";
import { monthValue, usePlan } from "./common";
import { GapCards } from "./GapCards";

type Role = ReturnType<typeof gapRoles>[number];
function RoleInfo({ row, projects }: { row: Role; projects: GapProject[] }) {
  const { m, s } = usePlan();
  const { people, total } = row;
  const repeated = duplicateNames(m.people.values());
  const balance = useMemo(() => {
    if (!row.id || !people.length) return null;
    let { from, to } = projects[0].project;
    for (const { project, phases } of projects) {
      if (project.from < from) from = project.from;
      if (project.to > to) to = project.to;
      for (const phase of phases) {
        if (phase.from && phase.from < from) from = phase.from;
        if (phase.to > to) to = phase.to;
      }
    }
    return {
      from,
      to,
      free: roleAvailability(people, m, s.data.calendar, from, to),
    };
  }, [projects, m, s.data.calendar, people, row.id]);
  return (
    <div className="gapRoleInfo">
      <span>
        未指派 {total.unassigned} 人日 · 超载 {total.conflict} 人日
        {total.undated > 0 && " · 另有未排期 " + total.undated + " 人日"}
      </span>
      {!row.id ? (
        <small>岗位待确认，无法估算同岗位余量。</small>
      ) : (
        <>
          <small>
            未指派需求中，同岗位当日余量不足 {total.shortage} 人日。
            {!people.length && "工作组暂无同岗位成员。"}
          </small>
          {balance && (
            <details>
              <summary>
                同岗成员 {people.length} 人 · 全组区间余量 {balance.free} 人日
              </summary>
              <small>
                {people.map((p) => displayName(p, repeated)).join("、")}
              </small>
              <small>
                {balance.from} 至 {balance.to}
                ，各工作日余量合计。不同日期的余量无法相互抵扣，指派前请核对技能和排期。
              </small>
            </details>
          )}
        </>
      )}
    </div>
  );
}
type View = "pending" | "conflict" | { role: string };
const size = (lines: GapLine[]) =>
  new Set(lines.map((l) => l.item.task.id)).size;
export function GapOverview({
  total,
  projects,
}: {
  total: GapStats;
  projects: GapProject[];
}) {
  const { m } = usePlan();
  const lines = useMemo(
    () => projects.flatMap((p) => p.phases.flatMap((h) => h.lines)),
    [projects],
  );
  const pending = useMemo(
    () => lines.filter((l) => isUnassigned(l.kind)),
    [lines],
  );
  const conflict = useMemo(
    () => lines.filter((l) => l.kind === "conflict"),
    [lines],
  );
  const roles = useMemo(() => gapRoles(lines, m), [lines, m]);
  const [view, choose] = useState<View>();
  const [allRoles, expand] = useState(false);
  const role =
    typeof view === "object"
      ? roles.find((r) => r.id === view.role)
      : undefined;
  const selected =
    role ??
    (view === "pending" || view === "conflict"
      ? view
      : pending.length
        ? "pending"
        : "conflict");
  const active =
    typeof selected === "object"
      ? selected.lines
      : selected === "pending"
        ? pending
        : conflict;
  const count = size(active);
  const heading = role
    ? role.role || "岗位待确认"
    : selected === "pending"
      ? "已排期未指派"
      : "超载涉及事项";
  return (
    <>
      <div className="gapMetrics">
        <div>
          <span>人力缺口</span>
          <strong>{total.gap} 人日</strong>
          <small>{monthValue(total.gap)} 人月</small>
        </div>
        <button
          type="button"
          aria-label="查看未指派"
          aria-pressed={selected === "pending"}
          onClick={() => choose("pending")}
        >
          <span>
            <i />
            已排期未指派
          </span>
          <strong>{total.unassigned} 人日</strong>
          <small>
            {size(pending)} 项待指派 <ChevronRight size={14} />
          </small>
        </button>
        <button
          type="button"
          aria-label="查看超载"
          aria-pressed={selected === "conflict"}
          onClick={() => choose("conflict")}
        >
          <span>
            <i />
            已分配超载
          </span>
          <strong>{total.conflict} 人日</strong>
          <small>
            {size(conflict)} 项需协调 <ChevronRight size={14} />
          </small>
        </button>
      </div>
      {!!roles.length && (
        <div className="gapRoles">
          <strong>按岗位查看</strong>
          {roles.slice(0, allRoles ? roles.length : 5).map((r) => {
            const name = r.role || "岗位待确认";
            return (
              <button
                type="button"
                key={r.id}
                aria-pressed={role === r}
                aria-label={"查看岗位 · " + name}
                onClick={() => choose({ role: r.id })}
              >
                {name}{" "}
                <b>{r.total.gap > 0 ? r.total.gap + " 人日" : "未排期"}</b>
              </button>
            );
          })}
          {roles.length > 5 && (
            <button
              type="button"
              aria-expanded={allRoles}
              onClick={() => expand(!allRoles)}
            >
              {allRoles ? "收起岗位" : "全部 " + roles.length + " 个岗位"}
            </button>
          )}
        </div>
      )}
      {(!!count || !!view) && (
        <div className="gapFocus">
          <div className="gapFocusTitle">
            <strong>
              {heading} · {count} 项
            </strong>
            {selected === "pending" && total.shortage > 0 && (
              <span>其中同岗余量不足 {total.shortage} 人日</span>
            )}
            {role && (
              <button
                type="button"
                className="plain blue"
                onClick={() => choose(undefined)}
              >
                清除岗位筛选
              </button>
            )}
          </div>
          {role && <RoleInfo row={role} projects={projects} />}
          {count ? (
            <GapCards
              lines={active}
              key={JSON.stringify(
                selected === role ? ["role", role?.id] : selected,
              )}
              initial={3}
            />
          ) : (
            <small>当前范围暂无相关事项。</small>
          )}
        </div>
      )}
    </>
  );
}
