import { useEffect, useId, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Pin, Search } from "lucide-react";
import { fmt, type Person } from "../../domain/plan";
import { matchesRole } from "../../domain/staffing";
import { studioRemaining } from "../../domain/studioCapacity";
import { Avatar } from "../common";
import type { Command } from "./draft";
import {
  assignmentRequests,
  assignmentBalance,
  preview,
  type Preview,
  type Selection,
} from "./assignment";
import "./AssignPanel.css";

const PAGE_SIZE = 5;

function details(person: Person) {
  return [
    person.role,
    ...(person.skills?.map((s) => s.name + " " + s.level + " 级") ?? []),
  ]
    .filter(Boolean)
    .join(" · ");
}

function Candidate({
  selection,
  person,
  apply,
}: {
  selection: Selection;
  person: Person;
  apply: (cmd: Command) => void;
}) {
  const { ctx, ids, start } = selection;
  const uid = useId();
  const name = ctx.person(person.id);
  const skills = details(person);
  const free = start
    ? studioRemaining(ctx.candidateModel(), person.id, start, ctx.data.calendar)
    : undefined;
  const [result, setResult] = useState<{
    selection: Selection;
    value: Preview;
  }>();
  // Only simulate visible candidates. Once assignment passes, the user can
  // pick the person while the remaining batches are still being estimated.
  useEffect(() => {
    const estimate = preview(selection, person.id);
    function next() {
      const step = estimate.next();
      setResult({ selection, value: step.value });
      if (!step.done) timer = window.setTimeout(next, 0);
    }
    let timer = window.setTimeout(next, 0);
    return () => window.clearTimeout(timer);
  }, [selection, person.id]);
  const row = result?.selection === selection ? result.value : undefined;
  const roleHint = useMemo(() => {
    const required = ids
      .map((id) => ctx.task(id).role)
      .filter((role) => !matchesRole(role, person.role));
    if (!required.length) return "";
    const roles = [...new Set(required)];
    return (
      required.length +
      " 项角色不匹配 · 需要" +
      roles.slice(0, 2).join("、") +
      (roles.length > 2 ? "等角色" : "")
    );
  }, [ctx, ids, person.role]);
  const hasReason = Boolean(row?.reason || roleHint);
  return (
    <button
      type="button"
      className="studioAssignRow"
      aria-label={"分给" + name}
      aria-describedby={
        uid +
        "-skills " +
        uid +
        "-fit" +
        (hasReason ? " " + uid + "-reason" : "")
      }
      disabled={!row || row.blocked}
      onClick={() => apply({ kind: "assign", ids, owner: person.id })}
    >
      <Avatar p={person} size={28} />
      <span className="studioAssignIdentity">
        <strong title={name}>{name}</strong>
        <small id={uid + "-skills"} title={skills}>
          {skills || "未设置角色和技能"}
        </small>
      </span>
      <span className="studioAssignFit" id={uid + "-fit"}>
        <strong>{row?.label ?? "试排中…"}</strong>
        {free !== undefined && (
          <small className={free < 0 ? "red" : ""}>
            {free < 0 ? "超出 " : "余 "}
            {Math.abs(free)} 人日
          </small>
        )}
      </span>
      {hasReason && (
        <small id={uid + "-reason"} className="studioAssignReason">
          {row?.reason}
          {row?.reason && roleHint && <br />}
          {roleHint}
        </small>
      )}
    </button>
  );
}

export function AssignPanel(
  props: Selection & {
    apply: (cmd: Command) => void;
    fix: (id: string) => void;
  },
) {
  const { ctx, ids, firstDay, startFor, requested, apply, fix } = props;
  const [query, search] = useState("");
  const [page, setPage] = useState(0);
  const { people } = ctx.data;
  const input = useMemo(
    () => assignmentRequests(ctx, ids, requested),
    [ctx, ids, requested],
  );
  // The header and every candidate must use the same dated reference.
  const { date, notice } = assignmentBalance(props, input.starts);
  const selection = useMemo(
    () => ({ ctx, ids, start: date, firstDay, startFor, requested }),
    [ctx, ids, date, firstDay, startFor, requested],
  );
  const key = query.trim().toLowerCase();
  const matches = key
    ? people.filter((person) =>
        [ctx.person(person.id), person.id, details(person)]
          .join(" ")
          .toLowerCase()
          .includes(key),
      )
    : people;
  const pages = Math.ceil(matches.length / PAGE_SIZE);
  const tasks = ids.map(ctx.task);
  const dated = tasks.filter((t) => t.start).length;
  const fixedBlocked =
    ids.length === 1 &&
    (ctx.freezeNotice ||
      ctx.blocked.get(ids[0]) ||
      (tasks[0].delivery && "双阶段交付不能直接改为固定投入"));
  return (
    <div className="studioAssign">
      <div className="studioAssignSummary">
        <strong>
          {ids.length} 项 · {fmt(tasks.reduce((n, t) => n + t.days, 0))} 人日
        </strong>
        {ids.length === 1 && (
          <button
            type="button"
            className="btn"
            disabled={!!fixedBlocked || !people.length}
            title={fixedBlocked || "按工作日单独预留人力"}
            onClick={() => fix(ids[0])}
          >
            <Pin size={14} />
            设为固定投入
          </button>
        )}
      </div>
      {input.conflict ? (
        <p className="studioWarn" role="alert">
          {input.conflict}
        </p>
      ) : !people.length ? (
        <p role="status">人力池暂无成员，请先在「人力管理」中添加成员。</p>
      ) : (
        <>
          <p>
            {notice}
            {(date || !notice) &&
              (!date
                ? "批次起点未填写，可先分人。补全后可查看余量和预计完成日期。"
                : input.starts.size > 1
                  ? `已保留 ${input.starts.size} 个批次各自的起点，显示 ${date} 的余量。`
                  : startFor && ids.length > 1
                    ? `「${ctx.label(startFor, true)}」所在批次从 ${date} 起试排，显示当日余量。`
                    : dated < ids.length
                      ? `从 ${date} 起试排，显示首日余量。`
                      : `显示首个投入日 ${date} 的人力余量。`)}
          </p>
          <p>
            {dated > 0 &&
              (dated === ids.length
                ? "已排项保留原日期，改派时逐日核对余量。"
                : `${dated} 项保留原日期，仅预估其余 ${ids.length - dated} 项的完成日期。`)}
            {dated < ids.length &&
              (date
                ? "按优先级逐批预估，选人后可调整起点。"
                : notice
                  ? "可先分配负责人，暂不安排日期。"
                  : null)}
          </p>
          <div className="search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label="搜索负责人"
              placeholder="搜索姓名、角色或技能"
              value={query}
              onKeyDown={(e) => {
                if (e.key !== "Escape" || e.nativeEvent.isComposing || !query)
                  return;
                e.preventDefault();
                search("");
                setPage(0);
              }}
              onChange={(e) => {
                search(e.target.value);
                setPage(0);
              }}
            />
          </div>
          <div className="studioAssignList" key={page}>
            {matches
              .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
              .map((person) => (
                <Candidate
                  key={person.id}
                  selection={selection}
                  person={person}
                  apply={apply}
                />
              ))}
            {!matches.length && <p role="status">未找到匹配的成员</p>}
          </div>
          {pages > 1 && (
            <div className="studioAssignPager">
              <small aria-live="polite">
                {matches.length} 人 · 第 {page + 1} / {pages} 页
              </small>
              <button
                type="button"
                className="btn"
                aria-label="上一页成员"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="btn"
                aria-label="下一页成员"
                disabled={page + 1 >= pages}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
