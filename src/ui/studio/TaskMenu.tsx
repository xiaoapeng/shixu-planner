import { useLayoutEffect, useRef } from "react";
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  FileText,
  Group,
  Hourglass,
  Link2,
  Pin,
  Trash2,
  Ungroup,
  UserRound,
  X,
} from "lucide-react";
import { code, type Command, type Studio } from "./draft";
import "./TaskMenu.css";

export type MenuPoint = { x: number; y: number };
export type MergeOption = {
  id: string;
  label: string;
  conflict?: string;
  count: number;
};
export function TaskMenu({
  point,
  ctx,
  id,
  folded,
  previous,
  next,
  merges,
  close,
  details,
  expand,
  assign,
  editEffort,
  editDate,
  planFixed,
  link,
  apply,
  error,
  enabled,
}: {
  point?: MenuPoint;
  ctx: Studio;
  id: string;
  folded: boolean;
  previous?: string;
  next?: string;
  merges: MergeOption[];
  close: () => void;
  details: () => void;
  expand: () => void;
  assign: () => void;
  editEffort?: () => void;
  editDate?: () => void;
  planFixed: () => void;
  link: () => void;
  apply: (c: Command) => void;
  error: string;
  enabled: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const root = ref.current!;
    if (!point) return;
    const place = () => {
      const frame = root.parentElement!.getBoundingClientRect();
      root.style.left =
        Math.max(
          8,
          Math.min(point.x - frame.left, frame.width - root.offsetWidth - 8),
        ) + "px";
      root.style.top =
        Math.max(
          8,
          Math.min(point.y - frame.top, frame.height - root.offsetHeight - 8),
        ) + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(root);
    observer.observe(root.parentElement!);
    return () => observer.disconnect();
  }, [point]);
  const batch = ctx.batches.get(id);
  const ids = batch ?? [id];
  const name = batch
    ? code(ctx.numbers.get(id)!) + " 组 · " + ids.length + " 项"
    : "当前任务";
  const fixed = ctx.fixed.has(id);
  const blocked = ctx.blocked.get(id);
  const editable = enabled && !blocked;
  const fixedReason = ctx.fixedBlock(id);
  const role = point ? "menuitem" : undefined;
  const label = (previous: string) => (point ? undefined : previous);
  const expandHint = folded ? "展开选任务" : "特性详情";
  return (
    <section
      ref={ref}
      className={"studioPanel manage" + (point ? " atPointer" : "")}
      role={point ? "menu" : "region"}
      aria-label={point ? "排期操作" : "试排操作"}
      onKeyDown={(e) => {
        if (!point) return;
        if (e.key === "Tab") {
          e.preventDefault();
          close();
          return;
        }
        if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const options = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>(
            '[role="menuitem"]:enabled',
          ),
        );
        const index = options.indexOf(e.target as HTMLButtonElement);
        const i =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? options.length - 1
              : index + (e.key === "ArrowDown" ? 1 : -1);
        options[(i + options.length) % options.length]?.focus();
      }}
    >
      <div className="studioFlex panelTitle">
        <strong title={folded ? name : ctx.label(id)}>
          {folded ? name : ctx.label(id)}
        </strong>
        <button className="icon" aria-label="关闭操作面板" onClick={close}>
          <X />
        </button>
      </div>
      <div className="studioPanelBody">
        {error && (
          <p className="studioWarn" role="alert">
            {error}
          </p>
        )}
        {blocked && <p>{blocked}</p>}
        {ctx.freezeNotice && (
          <p className="studioWarn" role="status">
            {ctx.freezeNotice}
          </p>
        )}
        <button role={role} onClick={folded ? expand : details}>
          <FileText />
          {expandHint}
        </button>
        {editEffort && !folded && (
          <button role={role} onClick={editEffort}>
            <Hourglass />
            改工作量
            <small aria-hidden="true">{ctx.task(id).days} 人日</small>
          </button>
        )}
        {batch && !folded && (
          <button
            role={role}
            disabled={!enabled}
            onClick={() => apply({ kind: "split", id, mode: "detach" })}
          >
            <Ungroup />
            仅移出这项
          </button>
        )}
        {!folded && (
          <>
            <button
              role={role}
              aria-label={label(fixed ? "编辑固定投入" : "将本项设为固定投入")}
              disabled={!editable || !!fixedReason}
              title={fixedReason || undefined}
              onClick={planFixed}
            >
              <Pin />
              {fixed ? "编辑固定投入" : "设为固定投入"}
            </button>
            <button role={role} disabled={!enabled} onClick={link}>
              <Link2 />
              连接后续任务
            </button>
          </>
        )}
        {batch && <div className="studioScope">整组操作 · {name}</div>}
        {!fixed && (
          <button
            role={role}
            aria-label={label("更改负责人")}
            disabled={!editable}
            onClick={assign}
          >
            <UserRound />
            {batch ? "整组换人" : ctx.task(id).owner ? "换人" : "分配负责人"}
          </button>
        )}
        {editDate && (
          <button role={role} onClick={editDate}>
            <CalendarDays />
            {batch ? "整组改日期" : "改日期"}
          </button>
        )}
        <div className="studioMenuPair">
          <button
            role={role}
            aria-label={label("提高优先级")}
            disabled={!enabled || !previous}
            onClick={() =>
              previous && apply({ kind: "priority", id, target: previous })
            }
          >
            <ArrowUp />
            上移
          </button>
          <button
            role={role}
            aria-label={label("降低优先级")}
            disabled={!enabled || !next}
            onClick={() =>
              next && apply({ kind: "priority", id, target: next })
            }
          >
            <ArrowDown />
            下移
          </button>
        </div>
        {batch && (
          <button
            role={role}
            disabled={!enabled}
            aria-label="解散"
            onClick={() => apply({ kind: "split", id, mode: "all" })}
          >
            <Ungroup />
            解散<small>保留人选和日期</small>
          </button>
        )}
        {merges.map((m) => (
          <div key={m.id}>
            <button
              role={role}
              aria-label={m.label + "，共 " + m.count + " 项"}
              disabled={!enabled || !!m.conflict}
              onClick={() => apply({ kind: "merge", id, target: m.id })}
            >
              <Group />
              {m.label}
              <small>共 {m.count} 项</small>
            </button>
            {m.conflict && <p className="studioWarn">{m.conflict}</p>}
          </div>
        ))}
        <div className="studioMenuDanger">
          <button
            role={role}
            className="red"
            disabled={!editable || (!ctx.task(id).owner && !ctx.task(id).start)}
            aria-label={label(
              "清除" + (batch ? "整批" : "本项") + "日期与人选，保留依赖",
            )}
            onClick={() => apply({ kind: "release", ids })}
          >
            <Trash2 />
            清除{batch ? "整组" : ""}日期和人选
          </button>
        </div>
      </div>
    </section>
  );
}
