import { distinctLabels } from "../domain/names";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
} from "lucide-react";
import {
  actionableConflict,
  groupConflicts,
  type ConflictGroup,
  type ConflictItem,
} from "../domain/conflictGroups";
import { key, projectConflicts, type Cell } from "../domain/plan";
import { Avatar, Dialog, Select, usePlan } from "./common";
import { conflictItemLabels } from "./taskLabels";
import "./ConflictCards.css";

function Items({ items, daily }: { items: ConflictItem[]; daily: boolean }) {
  const { jump, open, s, modal } = usePlan();
  const names = distinctLabels(s.data.projects);
  const byProject = new Map<string, ConflictItem[]>();
  for (const row of items) {
    const id = row.item.project.id;
    const group = byProject.get(id) ?? [];
    group.push(row);
    byProject.set(id, group);
  }
  const [limit, more] = useState(() => {
    if (!modal.origin) return 6;
    // Grouping by project can change the order of the visible list.
    const order = [...byProject.values()].flat();
    return Math.max(
      6,
      1 + order.findIndex((x) => x.item.task.id === modal.origin?.task),
    );
  });
  let remaining = limit;
  return (
    <>
      {[...byProject.values()].map((group) => {
        if (remaining <= 0) return null;
        const shown = group.slice(0, remaining);
        remaining -= shown.length;
        const { project, feature } = group[0].item;
        const labels = conflictItemLabels(
          group.map(({ item }) => ({
            id: item.task.id,
            name: (item.overhead ? "公共投入 · " : "") + item.task.name,
          })),
        );
        return (
          <div className="conflictProject" key={project.id}>
            <span className={"chip c" + feature.color}>
              {names.get(project.id)}
            </span>
            {shown.map(({ item, load, first, count }) => (
              <button
                type="button"
                className="listRow"
                data-conflict-task={item.task.id}
                key={item.task.id}
                onClick={(e) =>
                  item.overhead
                    ? open("overhead", item.task.id, item.project.id)
                    : jump(item.task.id, first, {
                        day: first,
                        task: item.task.id,
                        owner: item.task.owner,
                        daily,
                        scroll:
                          e.currentTarget.closest("dialog")?.scrollTop ?? 0,
                      })
                }
              >
                <span>
                  {labels.get(item.task.id)}
                  {item.task.actual && <small> · 已完成</small>}
                </span>
                <small>
                  {!daily && count + " 天 · "}
                  {load} 人日
                </small>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        );
      })}
      {items.length > limit && (
        <button
          className="plain blue"
          type="button"
          onClick={() => more(limit + 6)}
        >
          查看更多事项（剩余 {items.length - limit} 项）
        </button>
      )}
    </>
  );
}

function dayItems(cell: Cell): ConflictItem[] {
  return cell.items.map(({ item, load }) => ({
    item,
    load,
    count: 1,
    first: cell.day,
  }));
}

function MemberCard({ group }: { group: ConflictGroup }) {
  const {
    open,
    m,
    modal: { origin },
  } = usePlan();
  const { person, days, items } = group;
  const restored =
    origin?.owner === person.id &&
    origin.daily &&
    days.some((d) => d.cell.day === origin.day);
  const [expanded, setExpanded] = useState(!!restored);
  const [day, choose] = useState(restored ? origin.day : "");
  const index = Math.max(
    0,
    days.findIndex((d) => d.cell.day === day),
  );
  const single = days.length === 1;
  const detail = single || expanded ? days[index] : null;
  const shown = detail
    ? dayItems(detail.cell).filter(({ item }) => !item.task.actual)
    : items;
  const done = detail?.done ?? group.done;
  return (
    <section className="conflict conflictCard">
      <div className="flex wrap conflictHead">
        <Avatar p={person} />
        <strong>{m.memberNames.get(person.id)}</strong>
        <strong className="conflictExcess push">
          需协调 {group.excess} 人日
        </strong>
      </div>
      <div className="conflictRange">
        {days[0].cell.day}
        {!single && " 至 " + days.at(-1)!.cell.day} · 冲突 {days.length} 天
      </div>
      <div className="flex wrap conflictActions">
        {items.some(({ item }) => !item.overhead) && (
          <button
            type="button"
            className="plain blue"
            onClick={() => open("coordinate", person.id)}
          >
            协调排期
          </button>
        )}
        {!single && (
          <button
            type="button"
            className="plain blue"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            逐日明细{" "}
            {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
        )}
      </div>
      {!single && detail && (
        <div className="conflictDate">
          <button
            type="button"
            className="icon"
            aria-label="上一个冲突日"
            disabled={!index}
            onClick={() => choose(days[index - 1].cell.day)}
          >
            <ChevronLeft />
          </button>
          <Select
            aria-label="冲突日期"
            value={detail.cell.day}
            onChange={(e) => choose(e.target.value)}
          >
            {days.map(({ cell }) => (
              <option key={cell.day} value={cell.day}>
                {cell.day}
              </option>
            ))}
          </Select>
          <button
            type="button"
            className="icon"
            aria-label="下一个冲突日"
            disabled={index === days.length - 1}
            onClick={() => choose(days[index + 1].cell.day)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      {detail ? (
        <p className="conflictCaption" role="status">
          已安排 {detail.cell.used} 人日 · 可用 {detail.cell.limit} 人日
          {!single && " · 当日需协调 " + detail.excess + " 人日"}
        </p>
      ) : (
        <p className="conflictCaption">冲突日投入 · {items.length} 项</p>
      )}
      {done > 0 && (
        <p className="conflictCaption">
          已完成项占用 {done} 人日，仅计入已安排投入。
        </p>
      )}
      {shown.every(({ item }) => item.overhead) && (
        <p className="conflictCaption">
          点击公共投入可调整范围、负责人或投入。
        </p>
      )}
      <Items
        key={detail?.cell.day ?? "summary"}
        items={shown}
        daily={!!detail}
      />
    </section>
  );
}

function DayCard({ cell }: { cell: Cell }) {
  const { m, open } = usePlan();
  const conflict = actionableConflict(cell);
  return (
    <section className="conflict conflictCard">
      <div className="flex wrap conflictHead">
        <Avatar p={cell.person} />
        <strong>{m.memberNames.get(cell.person.id)}</strong>
        {cell.day}
      </div>
      <p className={conflict ? "conflictExcess" : "conflictCaption"}>
        已安排 {cell.used} 人日 · 可用 {cell.limit} 人日
      </p>
      {conflict &&
        cell.items.some(({ item }) => !item.overhead && !item.task.actual) && (
          <button
            type="button"
            className="plain blue"
            onClick={() => open("coordinate", cell.person.id)}
          >
            协调排期
          </button>
        )}
      <Items items={dayItems(cell)} daily />
    </section>
  );
}

export function ConflictCards() {
  const {
    m,
    p,
    modal: { kind, id, sub, at, origin },
    open,
  } = usePlan();
  const body = useRef<HTMLDivElement>(null);
  const cell = kind === "cell" ? m.cells.get(key(id!, at!)) : undefined;
  const groups = useMemo(
    () =>
      kind === "cell"
        ? []
        : groupConflicts(
            kind === "allConflicts"
              ? m.conflicts
              : id
                ? (m.errors.get(id) ?? [])
                : projectConflicts(m, p.id, sub === "features"),
          ),
    [m, p.id, kind, id, sub],
  );
  const count = groups.reduce((n, g) => n + g.days.length, 0);
  const [limit, more] = useState(() =>
    Math.max(8, 1 + groups.findIndex((g) => g.person.id === origin?.owner)),
  );
  useLayoutEffect(() => {
    if (!origin) return;
    const frame = requestAnimationFrame(() => {
      const panel = body.current;
      if (!panel) return;
      const target = Array.from(
        panel.querySelectorAll<HTMLButtonElement>("[data-conflict-task]"),
      ).find((b) => b.dataset.conflictTask === origin.task);
      if (!target) return;
      const dialog = panel.closest("dialog");
      if (dialog) dialog.scrollTop = origin.scroll;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [origin]);
  // Each task belongs to one member. Grouping has already merged its
  // conflict dates, but cards also include work from the other projects.
  const projectTotals = useMemo(() => {
    if (kind !== "conflicts" || id) return null;
    let tasks = 0,
      overheads = 0;
    for (const group of groups) {
      for (const { item } of group.items) {
        if (item.project.id !== p.id) continue;
        if (!item.overhead) tasks++;
        else if (sub !== "features") overheads++;
      }
    }
    return { tasks, overheads };
  }, [groups, kind, id, p.id, sub]);
  return (
    <Dialog
      title={
        kind === "cell"
          ? "当日投入明细"
          : projectTotals
            ? "本项目冲突 " +
              (projectTotals.tasks + projectTotals.overheads) +
              " 项"
            : "人力冲突 · " + count + " 人次"
      }
      wide
      close={() => open()}
    >
      <div className="body conflictBody" ref={body}>
        {origin &&
          !m.errors
            .get(origin.task)
            ?.some(
              (c) => c.person.id === origin.owner && c.day === origin.day,
            ) &&
          kind !== "cell" && (
            <p role="status">原冲突已变化，以下为最新明细。</p>
          )}
        {kind === "cell" ? (
          cell ? (
            <DayCard cell={cell} />
          ) : (
            <p>当日暂无投入。</p>
          )
        ) : !groups.length ? (
          <p>暂无需要协调的冲突。</p>
        ) : (
          <>
            <p className="conflictCaption">
              {projectTotals && (
                <>
                  {projectTotals.tasks} 个执行项
                  {sub === "features"
                    ? "（不含公共投入）"
                    : "、" + projectTotals.overheads + " 项公共投入"}
                  ，共 {count} 人次。
                </>
              )}
              涉及 {groups.length} 名成员，按需协调人日排序。
              {kind === "conflicts" && "同日跨项目超载按成员合计。"}
              点击特性可定位首次冲突日。
            </p>
            {groups.slice(0, limit).map((group) => (
              <MemberCard key={group.person.id} group={group} />
            ))}
            {groups.length > limit && (
              <button
                type="button"
                className="btn"
                onClick={() => more(limit + 8)}
              >
                查看更多成员（剩余 {groups.length - limit} 名）
              </button>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
