import { useLayoutEffect, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronDown,
  Hourglass,
  UserRound,
  X,
} from "lucide-react";
import { fmt } from "../../domain/plan";
import { relationLabels } from "../../domain/relations";
import { renderDescription } from "../markdown";
import type { Studio } from "./draft";
import { InheritedPredecessors } from "./StudioDetails";
import { wireKey } from "./studioWires";
import "./TaskInspector.css";

const INLINE_LIMIT = 3;

function relatedTasks(edges: Studio["edges"], id: string) {
  let incoming = 0;
  let outgoing = 0;
  const preview: Studio["edges"] = [];
  for (const edge of edges) {
    if (edge.target === id) incoming++;
    else if (edge.id === id) outgoing++;
    else continue;
    if (preview.length < INLINE_LIMIT) preview.push(edge);
  }
  return { incoming, outgoing, total: incoming + outgoing, preview };
}

function InspectorRisks({ issues }: { issues: string[] }) {
  const [expanded, setExpanded] = useState(false);
  const compact = issues.length > INLINE_LIMIT;
  return (
    <div className="studioInspectorRisks">
      {compact && (
        <button
          className="studioInspectorRisk"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "收起" : "查看"} {issues.length} 条风险
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      )}
      {(!compact || expanded) &&
        issues.map((issue, i) => (
          <p className="studioWarn" key={i}>
            {issue}
          </p>
        ))}
    </div>
  );
}

// Keep this inspector independent of the editing panels. Opening it never
// replaces the board, changes its width, or applies a tentative date.
export function TaskInspector({
  ctx,
  id,
  keyboard,
  provisional,
  close,
  owner,
  effort,
  date,
  relations,
}: {
  ctx: Studio;
  id: string;
  keyboard: boolean;
  provisional: boolean;
  close: () => void;
  owner?: () => void;
  effort?: () => void;
  date?: () => void;
  relations: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current!;
    const shell = panel.closest(".studioShell")!;
    if (keyboard) panel.focus({ preventScroll: true });
    const position = () => {
      const row = shell
        .querySelector(".studioName[aria-current=true]")
        ?.closest(".studioRow");
      const board = shell.querySelector(".studioView");
      if (!row || !board) return;
      const rect = row.getBoundingClientRect();
      const bounds = board.getBoundingClientRect();
      const top = shell.getBoundingClientRect().top;
      // The sticky scale and the capacity strip remain interactive.
      const rulerBottom =
        board.querySelector(".studioHead")?.getBoundingClientRect().bottom ??
        bounds.top;
      const balanceTop =
        board.querySelector(".studioBalance")?.getBoundingClientRect().top ??
        bounds.bottom;
      const below = balanceTop - rect.bottom - 12;
      const above = rect.top - rulerBottom - 12;
      // Keep the selected bar visible, including at the end of the month.
      if (Math.max(below, above) < 150) {
        const height = Math.min(
          460,
          Math.max(145, balanceTop - rulerBottom - 10),
        );
        panel.style.top = Math.max(4, balanceTop - height - 5 - top) + "px";
        panel.style.maxHeight = height + "px";
        return;
      }
      panel.style.top =
        (below >= above ? rect.bottom + 6 : rulerBottom + 6) - top + "px";
      panel.style.maxHeight = Math.max(below, above) + "px";
    };
    position();
    const observe = new ResizeObserver(position);
    observe.observe(shell);
    return () => observe.disconnect();
  }, [id, keyboard]);
  const node = ctx.tree.byId.get(id)!;
  const item = ctx.model.items.get(id)!;
  const task = item.task;
  const fixed = ctx.fixed.get(id);
  const group = ctx.batches.get(id);
  const issues = ctx.issues.get(id);
  const { incoming, outgoing, total, preview } = relatedTasks(ctx.edges, id);
  const parents = [];
  for (
    let parent = ctx.tree.byId.get(node.parentId);
    parent;
    parent = ctx.tree.byId.get(parent.parentId)
  ) {
    if (parent.feature?.description) parents.unshift(parent.feature);
  }
  const dates = item.start
    ? item.start + (item.end !== item.start ? " – " + item.end : "")
    : "未排期";
  return (
    <section
      className="studioInspector"
      ref={ref}
      role="region"
      aria-label="特性详情"
      tabIndex={-1}
    >
      <div className="panelTitle studioFlex">
        <strong>特性详情</strong>
        <button className="icon" aria-label="关闭特性详情" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <div className="studioInspectorBody">
        <h3>{ctx.label(id)}</h3>
        <dl>
          <dt>负责人</dt>
          <dd>{ctx.person(task.owner)}</dd>
          <dt>工作量</dt>
          <dd>
            {task.mode === "unknown" ? "待估算" : fmt(task.days) + " 人日"}
          </dd>
          <dt>{provisional ? "试排日期" : "计划日期"}</dt>
          <dd>
            {dates}
            {provisional && <span className="studioTentative">未确认</span>}
          </dd>
          {task.actual && (
            <>
              <dt>实际完成</dt>
              <dd>{task.actual}</dd>
            </>
          )}
          {task.delivery && (
            <>
              <dt>开发准出</dt>
              <dd>{task.delivery.actual || item.release || "未排期"}</dd>
            </>
          )}
          {fixed && (
            <>
              <dt>固定投入</dt>
              <dd>{fixed.rate} 人日 / 工作日</dd>
            </>
          )}
          {task.role && (
            <>
              <dt>所需角色</dt>
              <dd>{task.role}</dd>
            </>
          )}
          {!!task.skills?.length && (
            <>
              <dt>技能要求</dt>
              <dd>
                {task.skills
                  .map((s) => s.name + " " + s.level + " 级")
                  .join("、")}
              </dd>
            </>
          )}
          {ctx.risks.get(id)?.deadlines[0] && (
            <>
              <dt>阶段截止</dt>
              <dd>{ctx.risks.get(id)!.deadlines[0].date}</dd>
            </>
          )}
        </dl>
        {(owner || date || effort) && (
          <div className="studioInspectorActions">
            {effort && (
              <button className="btn" onClick={effort}>
                <Hourglass />
                改工作量
              </button>
            )}
            {owner && (
              <button className="btn" onClick={owner}>
                <UserRound />
                {task.owner ? "更换负责人" : "选择负责人"}
              </button>
            )}
            {date && (
              <button className="btn" onClick={date}>
                <CalendarDays />
                {fixed ? "编辑固定投入" : "调整日期"}
              </button>
            )}
          </div>
        )}
        {group && group.length > 1 && (
          <p>改派或移动会同时调整本批 {group.length} 项。</p>
        )}
        {ctx.blocked.get(id) && <p>{ctx.blocked.get(id)}</p>}
        {issues && <InspectorRisks issues={issues} />}
        {total > 0 && (
          <div className="studioInspectorLinks">
            {total > INLINE_LIMIT && (
              <span>
                前置 {incoming} · 后续 {outgoing}
              </span>
            )}
            <button className="link" onClick={relations}>
              查看相关依赖（{total}）
            </button>
            {total <= INLINE_LIMIT &&
              preview.map((edge) => (
                <p key={wireKey(edge)}>
                  {edge.target === id ? "前置" : "后续"} ·{" "}
                  {ctx.dependencyPath(
                    edge.target === id ? edge.id : edge.target,
                  )}{" "}
                  · {relationLabels[edge.type as keyof typeof relationLabels]}
                  {edge.release ? " · 开发准出" : ""}
                  {edge.lag ? " · 间隔 " + edge.lag + " 工作日" : ""}
                </p>
              ))}
          </div>
        )}
        <InheritedPredecessors ctx={ctx} id={id} key={id} />
        <h4>需求描述</h4>
        {task.description ? (
          <article
            className="mdPreview"
            dangerouslySetInnerHTML={{
              __html: renderDescription(task.description),
            }}
          />
        ) : (
          <p>暂无描述</p>
        )}
        {parents.map((f) => (
          <details key={f.id}>
            <summary>{f.name} · 上级特性</summary>
            <article
              className="mdPreview"
              dangerouslySetInnerHTML={{
                __html: renderDescription(f.description!),
              }}
            />
          </details>
        ))}
      </div>
    </section>
  );
}
