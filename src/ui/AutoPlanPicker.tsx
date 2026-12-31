import { type RefObject, useId, useMemo, useRef, useState } from "react";
import { labelSearchKey } from "../domain/names";
import {
  ChevronDown,
  ChevronUp,
  ListOrdered,
  Search,
  Users,
} from "lucide-react";
import {
  schedule,
  type Calendar,
  type Person,
  type Project,
  type Task,
} from "../domain/plan";
import { indexTree } from "../domain/tree";
import { pathOf } from "../domain/treeActions";
import { Avatar } from "./common";
import "./AutoPlanPicker.css";

type Props = {
  project: Project;
  people: Person[];
  tasks: Task[];
  calendar: Calendar;
  ids: string[];
  members: string[];
  onTasks: (ids: string[]) => void;
  onMembers: (ids: string[]) => void;
  disabled: boolean;
};

type Option = {
  id: string;
  name: string;
  detail: string;
  person?: Person;
  dated: boolean;
  period?: { start: string; end: string };
};

function options(
  items: (Task | Person)[],
  project?: Project,
  calendar?: Calendar,
) {
  const tree = project && indexTree(project);
  const counts = new Map<string, number>();
  for (const { name } of items) counts.set(name, (counts.get(name) ?? 0) + 1);
  return items.map((item): Option => {
    const { id, name, role, skills } = item;
    const task = "days" in item ? item : null;
    const end = task?.start && calendar ? schedule(task, calendar).end : "";
    const detail = [
      task && tree && pathOf(tree, tree.byId.get(id)?.parentId ?? ""),
      task && (task.mode === "unknown" ? "待估算" : task.days + " 人日"),
      task?.locked && "已锁定",
      role,
      skills?.map((s) => s.name + " " + s.level + " 级").join("、"),
      counts.get(name)! > 1 && "编号 " + id,
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      id,
      name,
      detail,
      dated: !!task?.start,
      period: task?.start ? { start: task.start, end } : undefined,
      person: "windows" in item ? item : undefined,
    };
  });
}

function Selection({
  list,
  selected,
  change,
  disabled,
  ordered = false,
  panel,
  other,
}: {
  list: Option[];
  selected: string[];
  change: (ids: string[]) => void;
  disabled: boolean;
  ordered?: boolean;
  panel: RefObject<HTMLElement | null>;
  other: { panel: RefObject<HTMLElement | null>; count: number };
}) {
  const uid = useId();
  const [query, search] = useState("");
  const [selectedView, showSelected] = useState(false);
  const only = selectedView && selected.length > 0;
  const noun = ordered ? "执行项" : "成员";
  const title = ordered ? noun : "候选成员";
  const rank = new Map(selected.map((id, i) => [id, i]));
  const datedCount = ordered ? list.filter((row) => row.dated).length : 0;
  const undatedCount = list.length - datedCount;
  const [fixed, switchGroup] = useState(
    () =>
      datedCount > 0 &&
      (!undatedCount ||
        list.some((row) => row.id === selected.at(-1) && row.dated)),
  );
  const dated = !!datedCount && (fixed || !undatedCount);
  const key = labelSearchKey(query);
  const shown = list.filter(
    ({ id, name, detail, dated: hasDate }) =>
      (only ? rank.has(id) : hasDate === dated) &&
      (!key || labelSearchKey(name + " " + detail + " " + id).includes(key)),
  );
  if (only && ordered) shown.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  const remaining = shown.filter((row) => !rank.has(row.id));
  function update(next: string[]) {
    if (!next.length || !selected.length) showSelected(false);
    change(next);
  }
  function move(from: number, to: number) {
    const next = [...selected];
    [next[from], next[to]] = [next[to], next[from]];
    update(next);
  }
  return (
    <section
      ref={panel}
      tabIndex={-1}
      className="autoPickPanel"
      aria-label={title}
    >
      <div className="autoPickTitle">
        {ordered ? <ListOrdered size={18} /> : <Users size={18} />}
        <strong>{title}</strong>
        <span aria-live="polite">
          已选 {selected.length} / {list.length}
        </span>
        <button
          type="button"
          className="autoPickJump"
          onClick={() => {
            other.panel.current?.focus({ preventScroll: true });
            other.panel.current?.scrollIntoView({ block: "center" });
          }}
        >
          {ordered ? "候选成员" : "执行项"} {other.count}
          {ordered ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
      </div>
      <p>
        {ordered
          ? "按勾选顺序排期，依赖和已有排期优先。"
          : selected.length
            ? "仅在所选成员中按技能和可用人力匹配。"
            : "未选择成员时仅排日期，不指派负责人。"}
      </p>
      {list.length > 0 ? (
        <>
          {!!datedCount && (
            <div className="autoPickGroups" role="group" aria-label="排期状态">
              {[false, true].map((value) => {
                const label = value ? "已排期未指派" : "未排期";
                const count = value ? datedCount : undatedCount;
                return (
                  <button
                    type="button"
                    key={label}
                    aria-label={label}
                    aria-pressed={!only && dated === value}
                    disabled={disabled || !count}
                    onClick={() => {
                      switchGroup(value);
                      showSelected(false);
                      search("");
                    }}
                  >
                    {label}
                    <b>{count}</b>
                  </button>
                );
              })}
            </div>
          )}
          <div className="search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label={"搜索" + noun}
              placeholder={
                ordered ? "搜索名称、上级或技能" : "搜索姓名、角色或技能"
              }
              value={query}
              disabled={disabled}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <div className="autoPickTools">
            <button
              type="button"
              disabled={disabled || !selected.length}
              aria-pressed={only}
              aria-label={"只看已选" + noun}
              onClick={() => {
                showSelected(!only);
                search("");
              }}
            >
              {only ? "显示全部" : "只看已选"}
            </button>
            <button
              type="button"
              aria-label={key ? "全选匹配的" + noun : "全选" + noun}
              disabled={disabled || !remaining.length}
              onClick={() =>
                update([...selected, ...remaining.map((row) => row.id)])
              }
            >
              {key ? "全选匹配项" : datedCount ? "全选本组" : "全选"}
            </button>
            <button
              type="button"
              aria-label={"清空" + noun}
              disabled={disabled || !selected.length}
              onClick={() => update([])}
            >
              {key || datedCount ? "清空全部" : "清空"}
            </button>
          </div>
          <ul
            key={only ? "selected" : dated ? "dated" : "all"}
            className="autoPickList"
            aria-label={title + "列表"}
          >
            {shown.length === 0 && <li>暂无匹配的{noun}</li>}
            {shown.map(({ id, name, detail, person, period }, i) => {
              const at = rank.get(id);
              const checked = at !== undefined;
              const desc = uid + "-" + i;
              return (
                <li key={id} data-selected={checked}>
                  <label className="check">
                    <input
                      type="checkbox"
                      aria-label={"选择" + noun + " " + name}
                      aria-describedby={desc}
                      disabled={disabled}
                      checked={checked}
                      onChange={() =>
                        update(
                          checked
                            ? selected.filter((v) => v !== id)
                            : [...selected, id],
                        )
                      }
                    />
                    {person && <Avatar p={person} size={28} />}
                    <span>
                      <b>{name}</b>
                      <small id={desc}>
                        {period && (
                          <>
                            仅指派负责人 · <time>{period.start}</time>
                            {!period.end
                              ? " · 交期待定"
                              : period.end !== period.start && (
                                  <>
                                    {" "}
                                    至 <time>{period.end}</time>
                                  </>
                                )}{" "}
                            ·{" "}
                          </>
                        )}
                        {detail}
                      </small>
                    </span>
                  </label>
                  {ordered && checked && (
                    <div className="autoPickOrder">
                      <span aria-label={"优先级 " + (at + 1)}>{at + 1}</span>
                      <button
                        type="button"
                        className="icon"
                        title="提高优先级"
                        aria-label={"上移 " + name}
                        disabled={disabled || at === 0}
                        onClick={() => move(at, at - 1)}
                      >
                        <ChevronUp size={18} />
                      </button>
                      <button
                        type="button"
                        className="icon"
                        title="降低优先级"
                        aria-label={"下移 " + name}
                        disabled={disabled || at === selected.length - 1}
                        onClick={() => move(at, at + 1)}
                      >
                        <ChevronDown size={18} />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p>{ordered ? "暂无可选执行项。" : "人力池暂无成员，可先安排日期。"}</p>
      )}
    </section>
  );
}

export function AutoPlanPicker({
  project,
  tasks,
  calendar,
  people,
  ids,
  members,
  onTasks,
  onMembers,
  disabled,
}: Props) {
  const jobs = useMemo(
    () => options(tasks, project, calendar),
    [tasks, project, calendar],
  );
  const pool = useMemo(() => options(people), [people]);
  const taskPanel = useRef<HTMLElement>(null);
  const memberPanel = useRef<HTMLElement>(null);
  return (
    <div className="autoPlanPicker">
      <Selection
        panel={taskPanel}
        other={{ panel: memberPanel, count: members.length }}
        list={jobs}
        selected={ids}
        change={onTasks}
        disabled={disabled}
        ordered
      />
      <Selection
        panel={memberPanel}
        other={{ panel: taskPanel, count: ids.length }}
        list={pool}
        selected={members}
        change={onMembers}
        disabled={disabled}
      />
    </div>
  );
}
