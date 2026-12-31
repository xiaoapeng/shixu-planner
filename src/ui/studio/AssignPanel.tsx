import { useEffect, useId, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Pin, Search } from "lucide-react";
import { fmt, type Person } from "../../domain/plan";
import { labelSearchKey } from "../../domain/names";
import { matchesRole } from "../../domain/staffing";
import { studioRemaining } from "../../domain/studioCapacity";
import { Avatar } from "../common";
import type { Command } from "./draft";
import {
  assignmentRequests,
  assignmentBalance,
  preservingCandidate,
  preview,
  type Preview,
  type Selection,
} from "./assignment";
import "./AssignPanel.css";

const PAGE_SIZE = 5;
type CandidateSelection = Selection & { estimates: Map<string, Preview> };

function Pager({
  subject,
  count,
  page,
  setPage,
}: {
  subject: "已选任务" | "成员";
  count: number;
  page: number;
  setPage: (page: number) => void;
}) {
  const pages = Math.ceil(count / PAGE_SIZE);
  if (pages < 2) return null;
  return (
    <div className="studioAssignPager">
      <small aria-live="polite">
        {count} {subject === "成员" ? "人" : "项"} · 第 {page + 1} / {pages} 页
      </small>
      <button
        type="button"
        className="btn"
        aria-label={"上一页" + subject}
        disabled={!page}
        onClick={() => setPage(page - 1)}
      >
        <ChevronLeft size={16} />
      </button>
      <button
        type="button"
        className="btn"
        aria-label={"下一页" + subject}
        disabled={page + 1 >= pages}
        onClick={() => setPage(page + 1)}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

// Checking every member at once can hold up the first five choices. Reuse
// completed estimates and yield between chunks so the picker stays usable.
function usePreservingMembers(selection: CandidateSelection, enabled: boolean) {
  const [result, setResult] = useState<{
    selection: CandidateSelection;
    members: Set<string>;
  }>();
  useEffect(() => {
    if (!enabled) return;
    const { ctx, estimates } = selection;
    const { people } = ctx.data;
    const members = new Set<string>();
    let next = 0;
    let preserves: ReturnType<typeof preservingCandidate> | undefined;
    function check() {
      const until = performance.now() + 6;
      preserves ??= preservingCandidate(selection, estimates);
      while (next < people.length) {
        const person = people[next++];
        if (preserves(person)) members.add(person.id);
        if (performance.now() >= until) break;
      }
      if (next < people.length) timer = window.setTimeout(check, 8);
      else setResult({ selection, members });
    }
    let timer = window.setTimeout(check, 0);
    return () => window.clearTimeout(timer);
  }, [selection, enabled]);
  return result?.selection === selection ? result.members : undefined;
}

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
  selection: CandidateSelection;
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
    selection: CandidateSelection;
    value: Preview;
  }>();
  // Only forecast undated work on the visible page. The user can
  // pick the person while the remaining batches are still being estimated.
  useEffect(() => {
    if (selection.estimates.has(person.id)) return;
    const estimate = preview(selection, person.id);
    let first = true;
    function next() {
      const cached = selection.estimates.get(person.id);
      if (cached) {
        setResult({ selection, value: cached });
        return;
      }
      // Publish eligibility immediately. Then group cheap segments into
      // short slices instead of waiting for a browser timer per segment.
      const until = performance.now() + 2;
      let step = estimate.next();
      if (!first)
        while (!step.done && performance.now() < until) step = estimate.next();
      first = false;
      if (step.done) selection.estimates.set(person.id, step.value);
      setResult({ selection, value: step.value });
      if (!step.done) timer = window.setTimeout(next, 0);
    }
    let timer = window.setTimeout(next, 0);
    return () => window.clearTimeout(timer);
  }, [selection, person.id]);
  const row =
    result?.selection === selection
      ? result.value
      : selection.estimates.get(person.id);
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
  const hasReason = Boolean(row?.reason || roleHint || row?.refit);
  return (
    <button
      type="button"
      className="studioAssignRow"
      data-refit={!!row?.refit || undefined}
      aria-label={"分给" + name}
      aria-describedby={
        uid +
        "-skills " +
        uid +
        "-fit" +
        (hasReason ? " " + uid + "-reason" : "")
      }
      disabled={!row || row.blocked}
      onClick={() =>
        apply({
          kind: "assign",
          ids,
          owner: person.id,
          ...(row?.refit && { refit: true }),
        })
      }
    >
      <Avatar p={person} size={28} />
      <span className="studioAssignIdentity">
        <strong title={name}>
          {name}
          {ids.every((id) => ctx.task(id).owner === person.id) && (
            <span className="studioCurrent">当前</span>
          )}
        </strong>
        <small id={uid + "-skills"} title={skills}>
          {skills || "未设置角色和技能"}
        </small>
      </span>
      <span className="studioAssignFit" id={uid + "-fit"}>
        <strong>{row?.refit ? "按余量改派" : (row?.label ?? "试排中…")}</strong>
        {free !== undefined && (
          <small className={free < 0 ? "red" : ""}>
            {free < 0 ? "超出 " : "余 "}
            {Math.abs(free)} 人日
          </small>
        )}
      </span>
      {hasReason && (
        <small id={uid + "-reason"} className="studioAssignReason">
          {row?.refit && (
            <span className="studioReassign">
              {row.refit.loads && <span>{row.refit.loads}</span>}
              <b>{row.refit.finish}</b>
              {row.label !== "按余量改派" && <span>{row.label}</span>}
            </span>
          )}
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
    focusSearch?: boolean;
    picking?: boolean;
  },
) {
  const { ctx, ids, startFor, requested, apply, fix } = props;
  const [query, search] = useState("");
  const [page, setPage] = useState(0);
  const [keep, onlyKeep] = useState(false);
  const [scope, setScope] = useState(ids);
  const [review, setReview] = useState<boolean>();
  const [reviewPage, setReviewPage] = useState(0);
  const offset = reviewPage * PAGE_SIZE;
  const reviewId = useId();
  const expanded = review ?? ids.length <= 3;
  // A new pick has different availability and can remove the current page.
  // Keep the typed name, but never filter using the previous tasks.
  if (scope !== ids) {
    setScope(ids);
    setPage(0);
    onlyKeep(false);
    setReviewPage(0);
  }
  const { people } = ctx.data;
  const input = useMemo(
    () => assignmentRequests(ctx, ids, requested),
    [ctx, ids, requested],
  );
  // The header and every candidate must use the same dated reference.
  const { date, notice } = assignmentBalance(props, input.starts);
  const tasks = ids.map(ctx.task);
  const dated = tasks.filter((t) => t.start).length;
  // Only pending work depends on the month being viewed. Preserve the
  // completed estimates for dated tasks while browsing the timeline.
  const firstDay = dated === ids.length ? date : props.firstDay;
  const selection = useMemo(
    () => ({
      ctx,
      ids,
      start: date,
      firstDay,
      startFor,
      requested,
      estimates: new Map<string, Preview>(),
    }),
    [ctx, ids, date, firstDay, startFor, requested],
  );
  const showKeep = dated === ids.length && !input.conflict && !!people.length;
  const alternatives = usePreservingMembers(selection, showKeep);
  // Never expose a retiming action under an active preserve-dates filter,
  // even for a single frame while new estimates are being computed.
  const candidates = !keep
    ? people
    : alternatives
      ? people.filter((p) => alternatives.has(p.id))
      : [];
  const key = labelSearchKey(query);
  const matches = key
    ? candidates.filter((person) =>
        labelSearchKey(
          [ctx.person(person.id), person.id, details(person)].join(" "),
        ).includes(key),
      )
    : candidates;
  const fixedBlocked = ids.length === 1 && ctx.fixedBlock(ids[0]);
  return (
    <div
      className="studioAssign"
      onKeyDown={(e) => {
        if (
          e.nativeEvent.isComposing ||
          !["ArrowDown", "ArrowUp"].includes(e.key)
        )
          return;
        const target = e.target as HTMLElement;
        if (!target.matches(".studioAssignRow, input[type=search]")) return;
        const options = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            "input[type=search], .studioAssignRow:enabled",
          ),
        );
        const at = options.indexOf(target);
        if (at < 0 || (!at && e.key === "ArrowUp")) return;
        e.preventDefault();
        options[at + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
      }}
    >
      {ids.length === 1 && (
        <div className="studioAssignTask" title={ctx.label(ids[0])}>
          {ctx.label(ids[0])}
          {tasks[0].owner && " · " + ctx.person(tasks[0].owner)}
        </div>
      )}
      <div className="studioAssignSummary">
        <strong aria-live="polite">
          {ids.length} 项 · {fmt(tasks.reduce((n, t) => n + t.days, 0))} 人日
        </strong>
        {ids.length === 1 ? (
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
        ) : (
          <button
            type="button"
            className="studioReviewToggle"
            aria-expanded={expanded}
            aria-controls={reviewId}
            onClick={() => setReview(!expanded)}
          >
            {expanded ? "收起任务" : "查看任务"}
            <ChevronRight size={14} />
          </button>
        )}
      </div>
      {ids.length > 1 && (
        <div id={reviewId} hidden={!expanded}>
          {expanded && (
            <>
              <ul
                className="studioPickedTasks"
                aria-label="已选任务"
                key={offset}
              >
                {ids.slice(offset, offset + PAGE_SIZE).map((id) => (
                  <li key={id}>
                    <span>{ctx.label(id)}</span>
                    <small>{fmt(ctx.task(id).days)} 人日</small>
                  </li>
                ))}
              </ul>
              <Pager
                subject="已选任务"
                count={ids.length}
                page={reviewPage}
                setPage={setReviewPage}
              />
            </>
          )}
        </div>
      )}
      {props.picking && (
        <small className="studioPickHint">点左侧方框继续多选，再点取消。</small>
      )}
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
                      : `首个投入日 ${date} · 分配前余量。`)}
          </p>
          <p>
            {dated > 0 &&
              (dated === ids.length
                ? "优先保留原排期。选「按余量改派」会调整每天投入和交期。"
                : `${dated} 项优先保留原排期，按余量改派会调整日期。另估 ${ids.length - dated} 项待排交期。`)}
            {dated < ids.length &&
              (date
                ? "选人后拖到日期或点「确认落位」。"
                : notice
                  ? "可先分配负责人，暂不安排日期。"
                  : null)}
          </p>
          <div className="studioAssignFilters">
            <div className="search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                autoFocus={
                  props.focusSearch &&
                  window.matchMedia("(pointer:fine)").matches
                }
                aria-label="搜索负责人"
                placeholder="搜索姓名、角色或技能"
                aria-keyshortcuts="ArrowDown"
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
            {showKeep && (
              <button
                type="button"
                className="btn studioKeep"
                title="只看能承接原日期和逐日投入的其他成员"
                aria-pressed={keep}
                disabled={!alternatives || (!keep && !alternatives.size)}
                onClick={() => {
                  onlyKeep(!keep);
                  setPage(0);
                }}
              >
                {alternatives ? `可保期 ${alternatives.size} 人` : "核对保期…"}
              </button>
            )}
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
            {!matches.length && (
              <p role="status">
                {keep && !alternatives
                  ? "正在核对可保期成员…"
                  : keep
                    ? "未找到可保期的匹配成员。取消筛选可查看按余量改派的人选。"
                    : "未找到匹配的成员"}
              </p>
            )}
          </div>
          <Pager
            subject="成员"
            count={matches.length}
            page={page}
            setPage={setPage}
          />
        </>
      )}
    </div>
  );
}
